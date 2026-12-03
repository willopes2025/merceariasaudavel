// Teste ponta a ponta das adaptações para a loja: taxa por parcelas e segunda maquininha, comissão por faixa de meta,
// contrato de experiência, módulos (clube, preparo), escala em rodízio, inscrição estadual da loja e feriado anual.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const pg = require('pg');
const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const SLUG = process.env.E2E_SLUG ?? 'mercearia-saudavel';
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
const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const db = new pg.Client({ connectionString: DB });
await db.connect();
console.log('Adaptações: maquininhas, comissão por faixa, experiência, módulos, escala e loja');
const token = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
const T = { token };
const me = ok(await call('/auth/me', T));
const storeId = (await db.query(`SELECT s.id FROM store s JOIN tenant t ON t.id = s.tenant_id WHERE t.slug = $1 AND s.active ORDER BY s.created_at LIMIT 1`, [SLUG])).rows[0].id;
await db.query(`UPDATE cash_session SET status = 'closed', closed_at = now() WHERE status = 'open' AND store_id = $1`, [storeId]);
ok(await call('/cash/open', { ...T, method: 'POST', body: { storeId, openingAmount: 0 } }), 201);
const produto = ok(await call('/products', { ...T, method: 'POST', body: { name: `Granola ${tag}`, kind: 'revenda', sku: `AD${tag}`, price: '100,00', memberPrice: '80,00', cost: '40,00', trackStock: false } }), 201);
const vender = (methodId, amount, extra = {}) => call('/sales', { ...T, method: 'POST', body: { storeId, items: [{ productId: produto.id, quantity: 1 }], payments: [{ methodId, amount, ...extra }] } });

await check('segunda maquininha: cria a forma, parcela até 12x e a taxa muda conforme as parcelas', async () => {
  const m = ok(await call('/payment-methods', { ...T, method: 'POST', body: { name: `Crédito Teste ${tag}`, kind: 'credito' } }), 201);
  ok(await call('/payment-methods', { ...T, method: 'POST', body: { name: `Crédito Teste ${tag}`, kind: 'credito' } }), 409);
  const fees = ok(await call('/payment-fees', T)).map(({ id, feePct, feeFixed, settleDays, reconcile, accountId }) => ({ id, feePct, feeFixed, settleDays, reconcile, accountId }));
  const meu = fees.find((f) => f.id === m.id);
  Object.assign(meu, { feePct: 2.2, settleDays: 1, maxInstallments: 12, installmentFees: [{ from: 2, to: 6, feePct: 2.9 }, { from: 7, to: 12, feePct: 3 }] });
  ok(await call('/payment-fees', { ...T, method: 'PUT', body: { methods: fees } }));
  assert.equal(ok(await call('/payment-methods', T)).find((x) => x.id === m.id).maxInstallments, 12);
  ok(await vender(m.id, 100, { installments: 13 }), 422);
  const a = ok(await vender(m.id, 100), 201);
  const b = ok(await vender(m.id, 100, { installments: 3 }), 201);
  const c = ok(await vender(m.id, 100, { installments: 10 }), 201);
  await call('/receivables?status=aberto', T);
  const taxa = async (sale) => Number((await db.query(`SELECT r.fee FROM receivable r JOIN sale s ON s.id = r.sale_id WHERE s.id = $1`, [sale.id])).rows[0].fee);
  assert.deepEqual([await taxa(a), await taxa(b), await taxa(c)], [2.2, 2.9, 3]);
  assert.equal(ok(await call(`/sales/${b.id}`, T)).payments[0].installments, 3);
  // Ao mudar a taxa da faixa, o que está a receber é recalculado pelas parcelas de cada venda.
  meu.installmentFees = [{ from: 2, to: 6, feePct: 3.1 }, { from: 7, to: 12, feePct: 3 }];
  ok(await call('/payment-fees', { ...T, method: 'PUT', body: { methods: fees } }));
  assert.deepEqual([await taxa(a), await taxa(b), await taxa(c)], [2.2, 3.1, 3]);
  const pix = ok(await call('/payment-methods', T)).find((x) => x.kind === 'pix');
  ok(await vender(pix.id, 100, { installments: 2 }), 422);
  ok(await call(`/payment-methods/${m.id}`, { ...T, method: 'PUT', body: { name: `Crédito Teste ${tag}`, active: false } }));
  assert.equal(ok(await call('/payment-methods', T)).find((x) => x.id === m.id).active, false);
});

await check('comissão por faixa de meta: a maior faixa atingida no mês vale sobre o mês inteiro', async () => {
  const antes = ok(await call('/commission-config', T));
  const mes = hoje.slice(0, 7);
  const linha = async () => ok(await call(`/reports/seller-commission?from=${mes}-01&to=${hoje}`, T)).find((r) => r.userId === me.id);
  const base = await linha();
  ok(await call('/commission-config', { ...T, method: 'PUT', body: { scope: 'vendedor', tiers: [{ name: 'Ouro', target: '1,00', pct: '1,3' }, { name: 'Prata', target: 0.5, pct: 1 }, { name: 'Diamante', target: 99999999, pct: 1.5 }] } }));
  const cfg = ok(await call('/commission-config', T));
  assert.deepEqual(cfg.tiers.map((t) => t.name), ['Prata', 'Ouro', 'Diamante']);
  try {
  const r = await linha();
  assert.equal(r.total, base.total);
  assert.equal(r.commission, Math.round((Math.round(r.total * 100) * 1.3) / 100) / 100);
  assert.ok(r.tiers[0].endsWith('Ouro'));
  ok(await call('/commission-config', { ...T, method: 'PUT', body: { scope: 'loja', tiers: [{ name: 'Loja', target: 99999999, pct: 9 }] } }));
  assert.ok((await linha()).tiers[0].endsWith('sem faixa'));
  } finally {
    ok(await call('/commission-config', { ...T, method: 'PUT', body: antes }));
  }
});

await check('contrato de experiência: 90 dias da admissão por padrão e aviso no sino 10 dias antes', async () => {
  const e = ok(await call('/hr/employees', { ...T, method: 'POST', body: { name: `Experiencia ${tag}`, admission: addDays(hoje, -85), contract: 'experiencia', storeId } }), 201);
  const lido = ok(await call('/hr/employees', T)).find((x) => x.id === e.id);
  assert.deepEqual([lido.contract, lido.experienceEnd], ['experiencia', addDays(hoje, 4)]);
  const aviso = ok(await call('/alerts', T)).find((a) => a.key === 'experiencia');
  assert.ok(aviso && aviso.title.includes(`Experiencia`) && aviso.path === '/funcionarios', JSON.stringify(aviso));
  ok(await call(`/hr/employees/${e.id}`, { ...T, method: 'PUT', body: { ...lido, contract: 'clt', experienceEnd: null, salary: 0, payDay: 5 } }));
  assert.equal(ok(await call('/hr/employees', T)).find((x) => x.id === e.id).experienceEnd, null);
  await db.query(`UPDATE employee SET active = false WHERE id = $1`, [e.id]);
});

await check('clube desligado: sem preço de membro e sem cashback; religado volta ao normal', async () => {
  const membro = ok(await call('/customers', { ...T, method: 'POST', body: { name: `Membro ${tag}`, phone: `279${String(Date.now()).slice(-8)}`, isMember: true } }), 201);
  const orcar = async () => ok(await call('/sales/quote', { ...T, method: 'POST', body: { storeId, customerId: membro.id, items: [{ productId: produto.id, quantity: 1 }] } }));
  assert.equal((await orcar()).total, 80);
  const antes = ok(await call('/settings/modules', T));
  assert.deepEqual(antes, { clube: true, preparo: true, totem: true });
  ok(await call('/settings/modules', { ...T, method: 'PUT', body: { clube: false, preparo: false, totem: true } }));
  try {
    const q = await orcar();
    assert.deepEqual([q.total, q.cashbackEarned, q.cashbackAvailable], [100, 0, 0]);
  } finally {
    ok(await call('/settings/modules', { ...T, method: 'PUT', body: antes }));
  }
  assert.equal((await orcar()).total, 80);
  ok(await call('/settings/modules'), 401);
});

await check('escala em rodízio de 2 semanas: exige domingo de início e alterna as folgas', async () => {
  const turno = { entrada: '09:00', saida: '18:00', saidaIntervalo: '12:00', voltaIntervalo: '13:00' };
  const s1 = [null, turno, turno, turno, turno, turno, null];
  const s2 = [null, turno, null, turno, turno, turno, turno];
  ok(await call('/hr/schedules', { ...T, method: 'POST', body: { name: `Rodizio ${tag}`, days: [...s1, ...s2], tolerancePunch: 5, toleranceDay: 15 } }), 422);
  ok(await call('/hr/schedules', { ...T, method: 'POST', body: { name: `Rodizio ${tag}`, days: [...s1, ...s2], cycleStart: '2026-11-30', tolerancePunch: 5, toleranceDay: 15 } }), 422);
  ok(await call('/hr/schedules', { ...T, method: 'POST', body: { name: `Rodizio ${tag}`, days: s1.slice(0, 5), tolerancePunch: 5, toleranceDay: 15 } }), 400);
  const esc = ok(await call('/hr/schedules', { ...T, method: 'POST', body: { name: `Rodizio ${tag}`, days: [...s1, ...s2], cycleStart: '2026-11-29', tolerancePunch: 5, toleranceDay: 15 } }), 201);
  const lida = ok(await call('/hr/schedules', T)).find((x) => x.id === esc.id);
  assert.deepEqual([lida.days.length, lida.cycleStart, lida.toleranceDay], [14, '2026-11-29', 15]);
  const f = ok(await call('/hr/employees', { ...T, method: 'POST', body: { name: `Escala ${tag}`, admission: '2026-11-01', scheduleId: esc.id, storeId } }), 201);
  const espelho = ok(await call(`/hr/clock/mirror/${f.id}?month=2026-12`, T));
  const dia = (d) => espelho.days.find((x) => x.date === d);
  // Terça 01/12 é semana 1 (trabalha); terça 08/12 é semana 2 (folga).
  assert.ok(dia('2026-12-01').expected > 0 && dia('2026-12-08').expected === 0, JSON.stringify([dia('2026-12-01'), dia('2026-12-08')]));
  await db.query(`UPDATE employee SET active = false, schedule_id = NULL WHERE id = $1`, [f.id]);
  await db.query(`UPDATE work_schedule SET active = false WHERE id = $1`, [esc.id]);
});

await check('loja guarda inscrição estadual e e-mail; feriado "todo ano" aparece em todos os anos', async () => {
  const loja = ok(await call('/stores', T)).find((s) => s.id === storeId);
  ok(await call(`/stores/${storeId}`, { ...T, method: 'PUT', body: { code: loja.code, name: loja.name, cnpj: loja.cnpj, phone: loja.phone, address: loja.address, stateRegistration: '205135137', email: 'Contato@Exemplo.com', active: true, stockStoreId: loja.stockStoreId } }));
  const l2 = ok(await call('/stores', T)).find((s) => s.id === storeId);
  assert.deepEqual([l2.stateRegistration, l2.email], ['205135137', 'contato@exemplo.com']);
  ok(await call(`/stores/${storeId}`, { ...T, method: 'PUT', body: { code: loja.code, name: loja.name, cnpj: loja.cnpj, phone: loja.phone, address: loja.address, stateRegistration: loja.stateRegistration, email: loja.email, active: true, stockStoreId: loja.stockStoreId } }));
  const nome = `Padroeira ${tag}`;
  ok(await call('/hr/holidays', { ...T, method: 'POST', body: { date: '2026-02-13', name: nome, recurring: true } }), 201);
  for (const ano of [2027, 2031]) assert.ok(ok(await call(`/hr/holidays?year=${ano}`, T)).some((f) => f.date === `${ano}-02-13` && f.name === nome && f.recurring));
  await db.query(`DELETE FROM holiday WHERE name = $1`, [nome]);
});

await db.end();
console.log(`\n${passed} verificações das adaptações passaram.`);
