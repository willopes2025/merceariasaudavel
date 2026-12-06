// Teste ponta a ponta do funil (CRM no modelo da Aritana): funis instalados, cards que andam sozinhos
// (WhatsApp → resposta → compra; clientes pelas compras; parceiros pelo cadastro), etapas, tarefas e gatilhos.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const pg = require('pg');
const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const SLUG = process.env.E2E_SLUG ?? 'mercearia-saudavel';
const SEGREDO = process.env.E2E_WA_SECRET ?? 'segredo-local-123';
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
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const db = new pg.Client({ connectionString: DB });
await db.connect();
console.log('Funil (CRM): funis que andam sozinhos, tarefas e gatilhos');
const token = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
const T = { token };
const status = ok(await call('/whatsapp/status', T));
if (status.provedor !== 'teste') {
  console.log('  (pulado: a API não está com WHATSAPP_PROVIDER=teste)');
  process.exit(0);
}
const sincronizar = async () => ok(await call('/funnels/sync', { ...T, method: 'POST' }));
const funis = ok(await call('/funnels', T));
const F = Object.fromEntries(funis.map((f) => [f.kind, f]));
const etapa = (kind, key) => F[kind].stages.find((s) => s.key === key);
const cardsDe = async (kind, busca) => ok(await call(`/funnels/${F[kind].id}/deals?busca=${encodeURIComponent(busca)}`, T));
const gatilhosCriados = [];

const local = `849${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const fone = `55${local}`;
let cardWa;

try {
  await check('três funis instalados, com os gatilhos prontos desligados', async () => {
    for (const k of ['atendimento', 'clientes', 'parceiros']) assert.ok(F[k], k);
    assert.deepEqual(F.atendimento.stages.map((s) => s.key), ['novo', 'atendimento', 'pedido', 'comprou', 'perdido']);
    const gs = ok(await call(`/funnels/${F.clientes.id}/triggers`, T));
    assert.ok(gs.length >= 2 && gs.every((g) => !g.active));
  });

  await check('conversa nova no WhatsApp vira card em "Novo contato"', async () => {
    ok(await call(`/whatsapp/in/${SLUG}/${SEGREDO}`, { method: 'POST', body: { phone: fone, name: `Funil ${tag}`, message: 'Oi, tem whey?', id: `fun-${tag}-1` } }));
    await sincronizar();
    const cs = await cardsDe('atendimento', local);
    assert.equal(cs.length, 1);
    cardWa = cs[0];
    assert.equal(cardWa.stageId, etapa('atendimento', 'novo').id);
    assert.ok(cardWa.conversationId);
    await sincronizar();
    assert.equal((await cardsDe('atendimento', local)).length, 1, 'não duplica');
  });

  await check('a equipe respondeu: vai para "Em atendimento" sozinho', async () => {
    ok(await call(`/whatsapp/conversations/${cardWa.conversationId}/messages`, { ...T, method: 'POST', body: { texto: 'Tem sim! Qual sabor?' } }));
    await sincronizar();
    const d = ok(await call(`/funnels/deals/${cardWa.id}`, T));
    assert.equal(d.stageId, etapa('atendimento', 'atendimento').id);
    assert.ok(d.events.some((e) => e.kind === 'etapa' && /equipe respondeu/.test(e.text)));
  });

  let cliente;
  await check('ela comprou: vai para "Comprou" (ganho) com o valor; e entra no funil de clientes', async () => {
    cliente = ok(await call('/customers', { ...T, method: 'POST', body: { name: `Cliente Funil ${tag}`, phone: local } }), 201);
    ok(await call(`/whatsapp/conversations/${cardWa.conversationId}`, { ...T, method: 'PATCH', body: { customerId: cliente.id } }));
    const storeId = (await db.query(`SELECT s.id FROM store s JOIN tenant t ON t.id = s.tenant_id WHERE t.slug = $1 AND s.active ORDER BY s.created_at LIMIT 1`, [SLUG])).rows[0].id;
    await db.query(`UPDATE cash_session SET status = 'closed', closed_at = now() WHERE status = 'open' AND store_id = $1`, [storeId]);
    ok(await call('/cash/open', { ...T, method: 'POST', body: { storeId, openingAmount: 0 } }), 201);
    const p = ok(await call('/products', { ...T, method: 'POST', body: { name: `Whey Funil ${tag}`, price: 149.9, cost: 80, trackStock: false, minStock: 0, kind: 'revenda' } }), 201);
    const pix = ok(await call('/payment-methods', T)).find((m) => m.kind === 'pix');
    ok(await call('/sales', { ...T, method: 'POST', body: { storeId, customerId: cliente.id, items: [{ productId: p.id, quantity: 1 }], payments: [{ methodId: pix.id, amount: 149.9 }] } }), 201);
    await sincronizar();
    const d = ok(await call(`/funnels/deals/${cardWa.id}`, T));
    assert.equal(d.stageId, etapa('atendimento', 'comprou').id);
    assert.equal(d.status, 'ganho');
    assert.equal(d.value, 149.9);
    const cc = await cardsDe('clientes', `Cliente Funil ${tag}`);
    assert.equal(cc.length, 1);
    assert.equal(cc[0].stageId, etapa('clientes', 'primeira').id);
    assert.ok(d.others.some((o) => o.funnelName === F.clientes.name), 'o card mostra o outro funil da mesma cliente');
  });

  await check('card na mão, nota, tarefa e responsável', async () => {
    let d = ok(await call('/funnels/deals', { ...T, method: 'POST', body: { funnelId: F.parceiros.id, title: `Nutri ${tag}`, phone: `(84) 9${local.slice(3)}`, note: 'Indicação da Daliane' } }), 201);
    assert.equal(d.stageId, etapa('parceiros', 'prospeccao').id);
    d = ok(await call(`/funnels/deals/${d.id}/tasks`, { ...T, method: 'POST', body: { title: 'Ligar para apresentar', dueAt: new Date(Date.now() - 3_600_000).toISOString() } }), 201);
    assert.equal(d.tasks.length, 1);
    assert.equal(d.lateTasks, 1);
    const minhas = ok(await call('/funnels/tasks', T));
    assert.ok(minhas.some((t) => t.dealId === d.id));
    d = ok(await call(`/funnels/tasks/${d.tasks[0].id}`, { ...T, method: 'PATCH', body: { done: true } }));
    assert.equal(d.openTasks, 0);
    assert.ok(d.events.some((e) => e.kind === 'nota' && e.text === 'Indicação da Daliane'));
  });

  await check('parceiro cadastrado: o card de prospecção vira "Parceiro ativo" e liga ao cadastro', async () => {
    const p = ok(await call('/partners', { ...T, method: 'POST', body: { name: `Nutri ${tag}`, kind: 'nutricionista', code: `F${tag}`.toUpperCase().slice(0, 12), commissionPct: 10, phone: `(84) 9${local.slice(3)}` } }), 201);
    await sincronizar();
    const cs = await cardsDe('parceiros', `Nutri ${tag}`);
    assert.equal(cs.length, 1);
    assert.equal(cs[0].stageId, etapa('parceiros', 'ativo').id);
    assert.equal(cs[0].partnerId, p.id);
  });

  await check('gatilho de etapa: manda WhatsApp, anota e cria tarefa', async () => {
    const gs = ok(await call('/funnels/triggers', { ...T, method: 'POST', body: { funnelId: F.atendimento.id, stageId: etapa('atendimento', 'perdido').id, name: `Teste ${tag}`, event: 'entrou_etapa', active: true, actions: [{ type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Volte sempre.' }, { type: 'criar_tarefa', title: 'Ligar para {nome}', dueHours: 24 }, { type: 'nota', text: 'Gatilho rodou' }] } }), 201);
    gatilhosCriados.push(gs.find((g) => g.name === `Teste ${tag}`).id);
    ok(await call(`/funnels/deals/${cardWa.id}`, { ...T, method: 'PATCH', body: { stageId: etapa('atendimento', 'perdido').id, lostReason: 'teste' } }));
    let d;
    for (let i = 0; i < 20; i++) {
      await espera(300);
      d = ok(await call(`/funnels/deals/${cardWa.id}`, T));
      if (d.events.some((e) => e.text === 'Gatilho rodou')) break;
    }
    assert.equal(d.status, 'perdido');
    assert.ok(d.events.some((e) => e.text === 'Gatilho rodou'), 'nota do gatilho');
    assert.ok(d.tasks.some((t) => t.title === `Ligar para ${d.title}`), 'tarefa do gatilho');
    const conv = ok(await call(`/whatsapp/conversations/${cardWa.conversationId}`, T));
    assert.ok(conv.messages.some((m) => m.direction === 'out' && m.text === `Oi, Cliente! Volte sempre.`), 'mensagem com o primeiro nome da cliente');
  });

  await check('gatilho com espera para se o card sai da etapa antes', async () => {
    const gs = ok(await call('/funnels/triggers', { ...T, method: 'POST', body: { funnelId: F.atendimento.id, stageId: etapa('atendimento', 'pedido').id, name: `Espera ${tag}`, event: 'entrou_etapa', active: true, actions: [{ type: 'esperar', minutes: 60 }, { type: 'nota', text: 'Não devia rodar' }] } }), 201);
    const g = gs.find((x) => x.name === `Espera ${tag}`);
    gatilhosCriados.push(g.id);
    ok(await call(`/funnels/deals/${cardWa.id}`, { ...T, method: 'PATCH', body: { stageId: etapa('atendimento', 'pedido').id } }));
    for (let i = 0; i < 20; i++) {
      await espera(300);
      const { rows } = await db.query(`SELECT step FROM trigger_run WHERE trigger_id = $1`, [g.id]);
      if (rows[0]?.step === 1) break;
    }
    ok(await call(`/funnels/deals/${cardWa.id}`, { ...T, method: 'PATCH', body: { stageId: etapa('atendimento', 'atendimento').id } }));
    await db.query(`UPDATE trigger_run SET run_at = now() - interval '1 minute' WHERE trigger_id = $1`, [g.id]);
    await sincronizar();
    const { rows } = await db.query(`SELECT status, error FROM trigger_run WHERE trigger_id = $1`, [g.id]);
    assert.deepEqual([rows[0].status, rows[0].error], ['cancelado', 'o card saiu da etapa']);
    const d = ok(await call(`/funnels/deals/${cardWa.id}`, T));
    assert.ok(!d.events.some((e) => e.text === 'Não devia rodar'));
  });

  await check('etapas: renomeia e cria; etapa do sistema não apaga; card em etapa da equipe não é mexido', async () => {
    const st = F.clientes.stages.map((s) => ({ id: s.id, name: s.name, color: s.color, outcome: s.outcome }));
    const semAuto = st.filter((s) => s.id !== etapa('clientes', 'sumida').id);
    assert.equal((await call(`/funnels/${F.clientes.id}/stages`, { ...T, method: 'PUT', body: { stages: semAuto } })).status, 422);
    const novas = ok(await call(`/funnels/${F.clientes.id}/stages`, { ...T, method: 'PUT', body: { stages: [...st, { name: `VIP ${tag}`, color: '#123456', outcome: 'aberta' }] } }));
    const vip = novas.find((f) => f.kind === 'clientes').stages.find((s) => s.name === `VIP ${tag}`);
    const card = (await cardsDe('clientes', `Cliente Funil ${tag}`))[0];
    ok(await call(`/funnels/deals/${card.id}`, { ...T, method: 'PATCH', body: { stageId: vip.id } }));
    await sincronizar();
    assert.equal((await cardsDe('clientes', `Cliente Funil ${tag}`))[0].stageId, vip.id);
    ok(await call(`/funnels/deals/${card.id}`, { ...T, method: 'PATCH', body: { stageId: etapa('clientes', 'primeira').id } }));
    ok(await call(`/funnels/${F.clientes.id}/stages`, { ...T, method: 'PUT', body: { stages: st } }));
  });

  await check('card do lead no varejo: campos, etiquetas, compras e card pela conversa', async () => {
    let d = ok(await call(`/funnels/deals/${cardWa.id}`, { ...T, method: 'PATCH', body: { extra: { como_conheceu: 'Instagram', interesse: 'Whey e pasta de amendoim' }, tags: ['Cliente VIP', 'Quer entrega', 'Cliente VIP'] } }));
    assert.deepEqual(d.extra, { como_conheceu: 'Instagram', interesse: 'Whey e pasta de amendoim' });
    assert.deepEqual(d.tags, ['Cliente VIP', 'Quer entrega']);
    d = ok(await call(`/funnels/deals/${cardWa.id}`, { ...T, method: 'PATCH', body: { extra: { interesse: '' } } }));
    assert.deepEqual(d.extra, { como_conheceu: 'Instagram' }, 'campo vazio sai');
    assert.equal(d.funnelName, F.atendimento.name);
    assert.equal(d.customer.purchases, 1);
    assert.equal(d.customer.totalSpent, 149.9);
    assert.match(d.customer.recentSales[0].items, /Whey Funil/);
    const daConversa = ok(await call(`/funnels/conversation/${cardWa.conversationId}`, T));
    assert.ok(daConversa.some((c) => c.id === cardWa.id) && daConversa.some((c) => c.funnelName === F.clientes.name), 'o card de atendimento e o de clientes aparecem ao lado da conversa');
    const r = ok(await call('/funnels/summary', T));
    assert.ok(typeof r.waiting === 'number' && typeof r.openTasks === 'number');
  });

  await check('envio em lote: os cards em aberto das etapas escolhidas', async () => {
    const p = ok(await call('/broadcasts/preview', { ...T, method: 'POST', body: { kind: 'funil', funnelId: F.clientes.id, stageIds: [etapa('clientes', 'primeira').id] } }));
    assert.ok(p.count >= 1);
    const nada = ok(await call('/broadcasts/preview', { ...T, method: 'POST', body: { kind: 'funil', funnelId: F.clientes.id, stageIds: [etapa('clientes', 'inativa').id] } }));
    assert.ok(nada.count < p.count || nada.count === 0);
  });

  await check('apagar conversa e ignorar o número: as próximas mensagens não entram', async () => {
    const outro = `55849${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    ok(await call(`/whatsapp/in/${SLUG}/${SEGREDO}`, { method: 'POST', body: { phone: outro, name: 'Pessoal', message: 'oi amor', id: `pes-${tag}-1` } }));
    const conv = (await db.query(`SELECT id FROM wa_conversation WHERE phone = $1`, [outro])).rows[0];
    ok(await call(`/whatsapp/conversations/${conv.id}?ignorar=1`, { ...T, method: 'DELETE' }));
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM wa_conversation WHERE phone = $1`, [outro])).rows[0].n, 0);
    assert.equal(ok(await call(`/whatsapp/in/${SLUG}/${SEGREDO}`, { method: 'POST', body: { phone: outro, message: 'de novo', id: `pes-${tag}-2` } })).recebidas, 0);
    ok(await call(`/whatsapp/ignored/${outro}`, { ...T, method: 'DELETE' }));
    assert.equal(ok(await call(`/whatsapp/in/${SLUG}/${SEGREDO}`, { method: 'POST', body: { phone: outro, message: 'voltei', id: `pes-${tag}-3` } })).recebidas, 1);
    await db.query(`DELETE FROM wa_conversation WHERE phone = $1`, [outro]);
  });
} finally {
  for (const id of gatilhosCriados) await call(`/funnels/triggers/${id}`, { ...T, method: 'DELETE' });
  await db.end();
}
console.log(`\n${passed} verificações passaram.`);
