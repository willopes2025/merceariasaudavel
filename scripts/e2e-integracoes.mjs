// Teste ponta a ponta de Configurações → Integrações: chaves gravadas pela tela, criptografadas no banco,
// valendo na hora (sem reiniciar) e com o .env do servidor como reserva.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const pg = require('pg');
const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const DB = process.env.E2E_DATABASE_URL;
const OWNER = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
if (!OWNER.email || !OWNER.password || !DB) {
  console.error('Defina E2E_EMAIL, E2E_PASSWORD e E2E_DATABASE_URL');
  process.exit(2);
}
let passed = 0;
async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const ok = (r, status) => {
  if (status) assert.equal(r.status, status, JSON.stringify(r.body));
  else assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const campo = (rep, grupo, key) => rep.groups.find((g) => g.id === grupo).fields.find((f) => f.key === key);

const db = new pg.Client({ connectionString: DB });
await db.connect();
console.log('Integrações: chaves pela tela');
const token = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
const T = { token };
const TESTE = ['ZAPI_CLIENT_TOKEN', 'MP_PAYER_EMAIL', 'TRAFFIC_SECRET'];
const limpar = () => call('/settings/integrations', { ...T, method: 'PUT', body: { values: Object.fromEntries(TESTE.map((k) => [k, null])) } });
await limpar();

try {
  await check('a tela lista os serviços e a gestão pode editar', async () => {
    const r = ok(await call('/settings/integrations', T));
    assert.equal(r.canEdit, true);
    for (const g of ['ia', 'whatsapp', 'mercadopago', 'email', 'ifood', 'cameras']) assert.ok(r.groups.some((x) => x.id === g), g);
    assert.equal(campo(r, 'whatsapp', 'ZAPI_CLIENT_TOKEN').set, false);
  });

  const segredo = 'zapi-token-de-teste-ABCD9876';
  await check('segredo grava criptografado e só volta o final', async () => {
    const r = ok(await call('/settings/integrations', { ...T, method: 'PUT', body: { values: { ZAPI_CLIENT_TOKEN: segredo, MP_PAYER_EMAIL: 'pagador@teste.com' } } }));
    const z = campo(r, 'whatsapp', 'ZAPI_CLIENT_TOKEN');
    assert.equal(z.set, true);
    assert.equal(z.source, 'tela');
    assert.equal(z.hint, '••••9876');
    assert.equal(z.value, null);
    assert.ok(!JSON.stringify(r).includes(segredo), 'a chave inteira não pode voltar para a tela');
    assert.equal(campo(r, 'mercadopago', 'MP_PAYER_EMAIL').value, 'pagador@teste.com');
    const { rows } = await db.query(`SELECT value, secret FROM integration_setting WHERE key = 'ZAPI_CLIENT_TOKEN'`);
    assert.equal(rows[0].secret, true);
    assert.ok(rows[0].value.startsWith('v1:') && !rows[0].value.includes(segredo), 'no banco fica criptografado');
  });

  await check('campo em branco mantém o valor; auditoria guarda só o nome do campo', async () => {
    const r = ok(await call('/settings/integrations', { ...T, method: 'PUT', body: { values: { ZAPI_CLIENT_TOKEN: '   ' } } }));
    assert.equal(campo(r, 'whatsapp', 'ZAPI_CLIENT_TOKEN').hint, '••••9876');
    const { rows } = await db.query(`SELECT data FROM audit_log WHERE action = 'integrations.update' ORDER BY created_at DESC LIMIT 5`);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((x) => !JSON.stringify(x.data).includes(segredo)));
  });

  await check('segredo gerado vale na hora, sem reiniciar (entrada da câmera)', async () => {
    const r = ok(await call('/settings/integrations/generate', { ...T, method: 'POST', body: { key: 'TRAFFIC_SECRET' } }));
    const link = r.groups.find((g) => g.id === 'cameras').links[0];
    assert.ok(link, 'o endereço da câmera aparece');
    const novo = link.url.split('/').pop();
    const slug = link.url.split('/').slice(-2, -1)[0];
    assert.ok(novo.length >= 24);
    ok(await call(`/traffic/in/${slug}/${novo}?in=0`));
    assert.equal((await call(`/traffic/in/${slug}/segredo-fluxo-123?in=0`)).status, 403, 'o segredo antigo do .env deixa de valer');
  });

  await check('apagar da tela volta a valer o .env', async () => {
    const r = ok(await limpar());
    const t = campo(r, 'cameras', 'TRAFFIC_SECRET');
    assert.equal(t.source, process.env.TRAFFIC_SECRET ? 'env' : null);
    assert.equal(campo(r, 'whatsapp', 'ZAPI_CLIENT_TOKEN').set, false);
  });

  await check('campo desconhecido e geração de campo comum são recusados', async () => {
    assert.equal((await call('/settings/integrations', { ...T, method: 'PUT', body: { values: { JWT_SECRET: 'x' } } })).status, 400);
    assert.equal((await call('/settings/integrations/generate', { ...T, method: 'POST', body: { key: 'ANTHROPIC_API_KEY' } })).status, 400);
  });
} finally {
  await limpar();
  await db.end();
}
console.log(`\n${passed} verificações passaram.`);
