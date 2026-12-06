// Teste ponta a ponta do Suporte da Wide: a loja abre o chamado, o Hub busca pela ponte e devolve número e resposta.
import assert from 'node:assert/strict';

const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const OWNER = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
const HUB = process.env.E2E_HUB_CHAVE ?? 'chave-hub-e2e';
let passed = 0;
async function call(path, { token, method = 'GET', body, hub } = {}) {
  const res = await fetch(BASE + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(hub ? { 'x-hub-chave': hub } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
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

console.log('Suporte da Wide');
const owner = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
let t;
await check('abrir chamado: validação e fica "enviando"', async () => {
  assert.equal((await call('/support/tickets', { token: owner, method: 'POST', body: { subject: 'oi', description: 'curto' } })).status, 400);
  t = ok(await call('/support/tickets', { token: owner, method: 'POST', body: { subject: 'Cupom não imprime', description: 'Na tela do caixa, ao finalizar, o cupom não sai.', category: 'erro', urgent: true } }), 201);
  assert.equal(t.status, 'enviando');
  assert.ok(ok(await call('/support/tickets', { token: owner })).some((x) => x.id === t.id));
});

await check('ponte: sem chave não entra; com chave o Hub vê o chamado', async () => {
  assert.equal((await call('/hub/chamados')).status, 401);
  assert.equal((await call('/hub/chamados', { hub: 'errada' })).status, 401);
  const p = ok(await call('/hub/chamados', { hub: HUB }));
  const meu = p.chamados.find((c) => c.id === t.id);
  assert.ok(meu && meu.urgente && meu.token === null);
});

await check('Hub devolve número e resposta; a loja responde e a mensagem vai na próxima busca', async () => {
  ok(await call(`/hub/chamados/${t.id}`, { hub: HUB, method: 'POST', body: { numero: 42, token: 'tok-e2e-123456', status: 'aguardando_cliente', mensagens: [{ autor: 'cliente', nome: 'Loja', texto: t.description, em: new Date().toISOString() }, { autor: 'wide', nome: 'Wide', texto: 'Qual impressora?', em: new Date().toISOString() }], enviadas: [] } }));
  let d = ok(await call(`/support/tickets/${t.id}`, { token: owner }));
  assert.equal(d.hubNumber, 42);
  assert.equal(d.status, 'aguardando_cliente');
  assert.ok(d.messages.some((m) => m.author === 'wide' && m.text === 'Qual impressora?'));
  d = ok(await call(`/support/tickets/${t.id}/messages`, { token: owner, method: 'POST', body: { text: 'Bematech MP-4200' } }), 201);
  assert.equal(d.status, 'andamento');
  const nova = d.messages.find((m) => m.text === 'Bematech MP-4200');
  assert.ok(nova.pending);
  const p = ok(await call('/hub/chamados', { hub: HUB }));
  assert.ok(p.chamados.find((c) => c.id === t.id).mensagensNovas.some((m) => m.id === nova.id));
  ok(await call(`/hub/chamados/${t.id}`, { hub: HUB, method: 'POST', body: { numero: 42, token: 'tok-e2e-123456', status: 'resolvido', mensagens: [{ autor: 'wide', nome: 'Wide', texto: 'Qual impressora?', em: new Date().toISOString() }, { autor: 'wide', nome: 'Wide', texto: 'Resolvido!', em: new Date().toISOString() }], enviadas: [nova.id] } }));
  d = ok(await call(`/support/tickets/${t.id}`, { token: owner }));
  assert.equal(d.status, 'resolvido');
  assert.equal(d.messages.filter((m) => m.author === 'wide').length, 2);
  assert.ok(!d.messages.find((m) => m.id === nova.id).pending);
});

console.log(`\n${passed} verificações do suporte passaram.`);
