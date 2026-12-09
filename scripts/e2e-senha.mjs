// Teste ponta a ponta da senha provisória: o sistema gera, a pessoa troca no primeiro acesso.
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
const tag = Date.now().toString(36);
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

const db = new pg.Client({ connectionString: DB });
await db.connect();
console.log('Senha provisória e troca no primeiro acesso');
const owner = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
const email = `senha-${tag}@teste.com`;
let user, temp, token;

try {
  await check('criar usuário sem senha: o sistema gera a provisória', async () => {
    user = ok(await call('/users', { token: owner, method: 'POST', body: { name: 'Maria Teste', email, whatsapp: '84999990000', roleCode: 'seller', storeIds: [] } }), 201);
    temp = user.tempPassword;
    assert.match(temp, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    assert.equal(user.mustChangePassword, true);
    const lista = ok(await call('/users', { token: owner }));
    const linha = lista.find((u) => u.id === user.id);
    assert.equal(linha.tempPassword, undefined, 'a senha não aparece de novo na lista');
    assert.equal(linha.mustChangePassword, true);
  });

  await check('com a provisória, só dá para ver quem é e trocar a senha', async () => {
    const r = ok(await call('/auth/login', { method: 'POST', body: { email, password: temp } }));
    token = r.accessToken;
    assert.equal(r.user.mustChangePassword, true);
    assert.equal(ok(await call('/auth/me', { token })).mustChangePassword, true);
    const bloqueado = await call('/products', { token });
    assert.equal(bloqueado.status, 403);
    assert.equal(bloqueado.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
  });

  await check('troca: confere a atual e não aceita repetir', async () => {
    assert.equal((await call('/auth/password', { token, method: 'POST', body: { currentPassword: 'errada-123', newPassword: 'MinhaSenha#2026' } })).status, 400);
    assert.equal((await call('/auth/password', { token, method: 'POST', body: { currentPassword: temp, newPassword: temp } })).status, 400);
    const me = ok(await call('/auth/password', { token, method: 'POST', body: { currentPassword: temp, newPassword: 'MinhaSenha#2026' } }));
    assert.equal(me.mustChangePassword, false);
    ok(await call('/products', { token }));
  });

  await check('depois da troca: a provisória deixa de valer e a nova entra', async () => {
    assert.equal((await call('/auth/login', { method: 'POST', body: { email, password: temp } })).status, 401);
    assert.equal(ok(await call('/auth/login', { method: 'POST', body: { email, password: 'MinhaSenha#2026' } })).user.mustChangePassword, false);
  });

  await check('esqueceu: a gestão gera nova provisória e a pessoa troca de novo', async () => {
    const r = ok(await call(`/users/${user.id}`, { token: owner, method: 'PUT', body: { name: 'Maria Teste', email, whatsapp: '84999990000', roleCode: 'seller', storeIds: [], active: true, resetPassword: true } }));
    assert.ok(r.tempPassword && r.tempPassword !== temp);
    assert.equal(r.mustChangePassword, true);
    assert.equal((await call('/auth/login', { method: 'POST', body: { email, password: 'MinhaSenha#2026' } })).status, 401);
    assert.equal(ok(await call('/auth/login', { method: 'POST', body: { email, password: r.tempPassword } })).user.mustChangePassword, true);
    const { rows } = await db.query(`SELECT data::text AS d FROM audit_log WHERE entity_id = $1`, [user.id]);
    assert.ok(rows.length >= 2 && rows.every((x) => !x.d.includes(r.tempPassword) && !x.d.includes(temp)), 'a senha nunca vai para a auditoria');
  });

  await check('esqueci a senha: configuração, código pelo WhatsApp da empresa, troca e login', async () => {
    const argon2 = require('argon2');
    assert.equal((await call('/settings/recovery', { token: owner, method: 'PUT', body: { recoveryPhone: '12', recoveryEmail: null } })).status, 400);
    const c = ok(await call('/settings/recovery', { token: owner, method: 'PUT', body: { recoveryPhone: '(84) 98888-7777', recoveryEmail: 'loja@teste.com' } }));
    assert.equal(c.recoveryPhone, '84988887777');
    // Cadastro que não existe: mesma resposta genérica.
    const g = ok(await call('/auth/forgot', { method: 'POST', body: { login: `ninguem-${tag}@teste.com` } }));
    assert.match(g.mensagem, /Se o e-mail ou CPF/);
    const r = ok(await call('/auth/forgot', { method: 'POST', body: { login: email.toUpperCase() } }));
    assert.match(r.mensagem, /WhatsApp \(84\) •••••-7777/);
    // O código real foi para o WhatsApp; no teste, troca o hash por um código conhecido.
    await db.query(`UPDATE password_reset SET code_hash=$1 WHERE user_id=$2 AND used_at IS NULL`, [await argon2.hash('123456'), user.id]);
    assert.equal((await call('/auth/reset', { method: 'POST', body: { login: email, code: '000000', newPassword: 'senha-nova-123' } })).status, 400);
    const lr = ok(await call('/auth/reset', { method: 'POST', body: { login: email, code: '123456', newPassword: 'senha-nova-123' } }));
    assert.ok(lr.accessToken && lr.user.email === email && !lr.user.mustChangePassword);
    ok(await call('/auth/login', { method: 'POST', body: { email, password: 'senha-nova-123' } }));
    // Código usado não vale de novo.
    assert.equal((await call('/auth/reset', { method: 'POST', body: { login: email, code: '123456', newPassword: 'outra-senha-123' } })).status, 400);
    // Funcionário pelo CPF.
    const cpf = '52998224725';
    await db.query(`UPDATE employee SET cpf=NULL WHERE regexp_replace(coalesce(cpf,''),'\\D','','g')=$1`, [cpf]);
    const tenant = (await db.query('SELECT tenant_id FROM app_user WHERE id=$1', [user.id])).rows[0].tenant_id;
    await db.query(`INSERT INTO employee (id, tenant_id, user_id, name, cpf, admission) VALUES (gen_random_uuid()::text, $1, $2, 'Maria Teste', '529.982.247-25', current_date) ON CONFLICT (user_id) DO UPDATE SET cpf=EXCLUDED.cpf`, [tenant, user.id]);
    const rc = ok(await call('/auth/forgot', { method: 'POST', body: { login: '529.982.247-25' } }));
    assert.match(rc.mensagem, /Enviamos um código/);
  });
} finally {
  if (user) await db.query(`UPDATE app_user SET status = 'inactive' WHERE id = $1`, [user.id]);
  await db.end();
}
console.log(`\n${passed} verificações passaram.`);
