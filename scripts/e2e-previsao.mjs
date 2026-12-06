// Teste ponta a ponta: previsão x real e parcelas nas contas a pagar e a receber (editar, confirmar, excluir uma ou todas).
import assert from 'node:assert/strict';

const BASE = (process.env.E2E_BASE ?? 'http://localhost:3000') + '/v1';
const OWNER = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
if (!OWNER.email || !OWNER.password) {
  console.error('Defina E2E_EMAIL e E2E_PASSWORD');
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

console.log('Previsão x real e parcelas (a pagar e a receber)');
const T = { token: ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken };
const chart = ok(await call('/chart-accounts', T)).find((c) => c.active && !c.group && c.dreLine === 'despesa_operacional');
const lista = async (q) => ok(await call(`/payables?status=all&q=${encodeURIComponent(`Prev ${tag}`)}&pageSize=100${q ?? ''}`, T));
let parcelas;

await check('previsão parcelada: divide o total em centavos e marca as parcelas', async () => {
  const antes = (await lista()).summary;
  const r = ok(await call('/payables', { ...T, method: 'POST', body: { description: `Prev ${tag}`, chartAccountId: chart.id, amount: '1.000,00', dueDate: addDays(hoje, 5), repeat: 3, split: 'parcelar', forecast: true } }), 201);
  parcelas = r.sort((a, b) => a.installment - b.installment);
  assert.deepEqual(parcelas.map((p) => p.amount), [333.34, 333.33, 333.33]);
  assert.ok(parcelas.every((p) => p.forecast && p.groupId === parcelas[0].groupId && p.installments === 3));
  assert.deepEqual(parcelas.map((p) => p.description), [`Prev ${tag} (1/3)`, `Prev ${tag} (2/3)`, `Prev ${tag} (3/3)`]);
  const depois = (await lista()).summary;
  assert.equal(Math.round((depois.forecastAmount - antes.forecastAmount) * 100), 100000, 'a previsão soma separada');
  assert.equal(depois.openAmount, antes.openAmount, 'o total real não muda');
  assert.equal((await lista('&kind=previsao')).items.length, 3);
  assert.equal((await lista('&kind=real')).items.length, 0);
});

await check('fluxo de caixa mostra a previsão separada e deixa tirar', async () => {
  const com = ok(await call(`/reports/cashflow?from=${hoje}&to=${addDays(hoje, 40)}&previsoes=sim`, T));
  const sem = ok(await call(`/reports/cashflow?from=${hoje}&to=${addDays(hoje, 40)}&previsoes=nao`, T));
  const dia = com.days.find((d) => d.date === parcelas[0].dueDate);
  assert.ok(dia.outForecast >= 333.34);
  const noPeriodo = parcelas.filter((p) => p.dueDate <= addDays(hoje, 40)).reduce((t, p) => t + p.amount, 0);
  assert.equal(Math.round((com.totals.out - sem.totals.out) * 100), Math.round(noPeriodo * 100));
});

await check('confirmar a previsão como real, com o valor de verdade (só esta parcela)', async () => {
  const p = ok(await call(`/payables/${parcelas[0].id}/confirm`, { ...T, method: 'POST', body: { amount: '350,00' } }));
  assert.deepEqual([p.forecast, p.amount], [false, 350]);
  const xs = (await lista()).items;
  assert.equal(xs.filter((x) => x.forecast).length, 2, 'as outras continuam previsão');
});

await check('editar esta e as próximas: valor e vencimento andam juntos', async () => {
  ok(await call(`/payables/${parcelas[1].id}`, { ...T, method: 'PUT', body: { scope: 'proximas', amount: 300, dueDate: addDays(parcelas[1].dueDate, 2) } }));
  const xs = (await lista()).items.sort((a, b) => a.installment - b.installment);
  assert.deepEqual(xs.map((x) => x.amount), [350, 300, 300]);
  assert.equal(xs[2].dueDate, addDays(parcelas[2].dueDate, 2));
  assert.equal(xs[0].dueDate, parcelas[0].dueDate, 'a anterior não mexe');
});

await check('excluir: a paga fica; todas as outras somem de uma vez', async () => {
  ok(await call(`/payables/${parcelas[0].id}/pay`, { ...T, method: 'POST', body: { paidDate: hoje } }));
  assert.equal((await call(`/payables/${parcelas[0].id}?scope=uma`, { ...T, method: 'DELETE' })).status, 409);
  const r = ok(await call(`/payables/${parcelas[1].id}?scope=todas`, { ...T, method: 'DELETE' }));
  assert.deepEqual([r.deleted, r.keptPaid], [2, 1]);
  const xs = (await lista()).items;
  assert.deepEqual(xs.map((x) => x.status), ['paid']);
  ok(await call(`/payables/${parcelas[0].id}/reopen`, { ...T, method: 'POST' }));
  assert.equal(ok(await call(`/payables/${parcelas[0].id}?scope=uma`, { ...T, method: 'DELETE' })).deleted, 1);
});

await check('a receber: previsão repetida, confirma todas, exclui uma e depois o resto', async () => {
  const r = ok(await call('/receivables', { ...T, method: 'POST', body: { description: `Rec ${tag}`, amount: '200,00', dueDate: addDays(hoje, 3), repeat: 3, split: 'repetir', forecast: true } }), 201);
  assert.equal(r.ids.length, 3);
  const lr = async () => ok(await call(`/receivables?status=todos&search=${encodeURIComponent(`Rec ${tag}`)}`, T)).sort((a, b) => a.installment - b.installment);
  let xs = await lr();
  assert.ok(xs.every((x) => x.forecast && x.net === 200 && x.installments === 3));
  const resumo = ok(await call('/receivables/summary', T));
  assert.ok(resumo.forecast >= 600);
  ok(await call(`/receivables/${xs[0].id}/confirm`, { ...T, method: 'POST', body: { scope: 'todas', amount: 210 } }));
  xs = await lr();
  assert.ok(xs.every((x) => !x.forecast && x.net === 210));
  assert.equal(ok(await call(`/receivables/${xs[1].id}?scope=uma`, { ...T, method: 'DELETE' })).deleted, 1);
  assert.equal((await lr()).length, 2);
  assert.equal(ok(await call(`/receivables/${xs[0].id}?scope=todas`, { ...T, method: 'DELETE' })).deleted, 2);
  assert.equal((await lr()).length, 0);
});

console.log(`\n${passed} verificações passaram.`);
