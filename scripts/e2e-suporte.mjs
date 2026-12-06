// Teste ponta a ponta do Suporte da Wide com um Hub de mentira (a API sobe com HUB_URL=http://localhost:3999 e HUB_CHAVE).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const OWNER = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
const CHAVE = process.env.E2E_HUB_CHAVE ?? 'chave-hub-e2e-1234567890';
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

// Hub de mentira: guarda os chamados em memória e confere a chave.
const chamados = [];
const recebidos = [];
const hub = createServer(async (req, res) => {
  let corpo = '';
  for await (const c of req) corpo += c;
  const b = corpo ? JSON.parse(corpo) : null;
  const send = (s, j) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (req.headers['x-hub-chave'] !== CHAVE) return send(401, { message: 'Chave do Hub inválida.' });
  const m = req.url.match(/^\/v1\/ponte\/suporte\/chamados(?:\/(\d+))?(?:\/(responder|cancelar))?$/);
  if (!m) return send(404, { message: 'não' });
  recebidos.push({ url: req.url, b });
  if (req.method === 'GET' && !m[1]) return send(200, chamados.map((c) => ({ numero: c.numero, titulo: c.titulo, categoria: c.categoria, prioridade: c.prioridade, status: c.status, solicitante: c.solicitante, criado_em: c.em, atualizado_em: c.em, mensagens: c.mensagens.length, ultimo_autor: c.mensagens.at(-1)?.autor ?? null })));
  if (req.method === 'POST' && !m[1]) {
    const c = { numero: 100 + chamados.length, titulo: b.titulo, categoria: b.categoria, prioridade: b.prioridade, status: 'aberto', solicitante: b.solicitante, em: new Date().toISOString(), mensagens: [{ autor: 'cliente', nome: b.solicitante, texto: b.descricao, em: new Date().toISOString() }], arquivos: b.anexos.map((a) => ({ nome: a.nome, url: 'https://hub/arq', em: new Date().toISOString() })) };
    chamados.push(c);
    return send(201, { numero: c.numero, token: 'x', acompanhar: 'https://hub/portal' });
  }
  const c = chamados.find((x) => x.numero === Number(m[1]));
  if (!c) return send(404, { message: 'Chamado não encontrado.' });
  if (req.method === 'GET') return send(200, { numero: c.numero, titulo: c.titulo, categoria: c.categoria, prioridade: c.prioridade, status: c.status, solicitante: c.solicitante, criado_em: c.em, atualizado_em: c.em, mensagens: c.mensagens, arquivos: c.arquivos });
  if (m[2] === 'responder') { c.mensagens.push({ autor: 'cliente', nome: b.nome, texto: b.texto, em: new Date().toISOString() }); c.status = 'andamento'; return send(201, { ok: true }); }
  if (m[2] === 'cancelar') { c.status = 'fechado'; return send(201, { ok: true }); }
  send(404, {});
});
await new Promise((r) => hub.listen(3999, r));

try {
  console.log('Suporte da Wide (ponte com o Hub)');
  const owner = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
  let numero;
  await check('abrir chamado: validação, vai para o Hub com quem abriu, prioridade e anexo', async () => {
    assert.equal((await call('/support/tickets', { token: owner, method: 'POST', body: { subject: 'oi', description: 'curto' } })).status, 400);
    const r = ok(await call('/support/tickets', { token: owner, method: 'POST', body: { subject: 'Cupom não imprime', description: 'Ao finalizar a venda o cupom não sai.', category: 'erro', urgent: true, screen: 'Caixa', attachments: [{ nome: 'print.png', base64: 'aGVsbG8=', tipo: 'image/png' }] } }), 201);
    numero = r.numero;
    const enviado = recebidos.find((x) => x.b?.titulo === 'Cupom não imprime').b;
    assert.equal(enviado.prioridade, 'urgente');
    assert.equal(enviado.tela, 'Caixa');
    assert.ok(enviado.solicitante);
    assert.equal(enviado.anexos.length, 1);
  });
  await check('lista e detalhe vêm do Hub; responder e cancelar', async () => {
    assert.ok(ok(await call('/support/tickets', { token: owner })).some((c) => c.numero === numero));
    let d = ok(await call(`/support/tickets/${numero}`, { token: owner }));
    assert.equal(d.arquivos.length, 1);
    d = ok(await call(`/support/tickets/${numero}/messages`, { token: owner, method: 'POST', body: { text: 'É a Bematech MP-4200' } }), 201);
    assert.equal(d.status, 'andamento');
    assert.ok(d.mensagens.some((m) => m.texto === 'É a Bematech MP-4200'));
    d = ok(await call(`/support/tickets/${numero}/cancel`, { token: owner, method: 'POST', body: { reason: 'resolvi' } }));
    assert.equal(d.status, 'fechado');
    assert.equal((await call('/support/tickets/99999', { token: owner })).status, 400);
  });
} finally {
  hub.close();
}
console.log(`\n${passed} verificações do suporte passaram.`);
