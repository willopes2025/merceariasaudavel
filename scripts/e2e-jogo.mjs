// Teste ponta a ponta do jogo do estilingue: página pública (/jogo), cadastro com
// nome e celular, limite por celular, prêmio do nível mais alto vencido, estoque,
// presente para outra pessoa antes de ver o código, entrega no caixa e permissões.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const pg = require('pg');
const ROOT = process.env.E2E_BASE ?? 'http://localhost:3000';
const BASE = ROOT + '/v1';
const DB = process.env.E2E_DATABASE_URL;
const SLUG = process.env.E2E_SLUG ?? 'mercearia-saudavel';
const OWNER = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
if (!DB || !OWNER.email || !OWNER.password) {
  console.error('Defina E2E_DATABASE_URL, E2E_EMAIL e E2E_PASSWORD');
  process.exit(2);
}
let passed = 0;
async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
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
const code = (r) => r.body?.error?.code;
const game = (p = '') => `/game-play/${SLUG}${p}`;
const randomPhone = () => `849${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

const db = new pg.Client({ connectionString: DB });
await db.connect();
console.log('Mercearia · Jogo do estilingue · ponta a ponta');
const owner = ok(await call('/auth/login', { method: 'POST', body: OWNER })).accessToken;
const tenantId = (await db.query(`SELECT id FROM tenant WHERE slug = $1`, [SLUG])).rows[0].id;
// Começa limpo: as contagens de estoque e de limite dependem das partidas anteriores.
await db.query(`DELETE FROM game_gift WHERE tenant_id = $1`, [tenantId]);
await db.query(`DELETE FROM game_play WHERE tenant_id = $1`, [tenantId]);
await db.query(`DELETE FROM game_settings WHERE tenant_id = $1`, [tenantId]);

const level = (prize, extra = {}) => ({ on: true, shots: 3, aim: 'completa', prize, desc: '', chance: 100, stock: null, ...extra });
const settings = (extra = {}) => ({
  active: true,
  pitch: 'Derrube os gulosos',
  consent: 'Aceito receber novidades',
  limit: 'dia',
  validDays: 7,
  showPrizes: true,
  noPrizeMsg: 'Não foi dessa vez',
  levels: [level('Brinde fácil'), level('Brinde médio'), level('Brinde difícil', { stock: 1 }), level('Brinde máximo')],
  consolation: { on: false, prize: '', desc: '', chance: 100, stock: null },
  gift: { on: false, prize: '', desc: '', stock: null },
  ...extra,
});
const save = async (s) => ok(await call('/game/settings', { token: owner, method: 'PUT', body: s }));
/** Finge que a partida começou há um minuto (o servidor recusa resultado rápido demais). */
const age = (playId) => db.query(`UPDATE game_play SET created_at = now() - interval '1 minute' WHERE id = $1`, [playId]);
const start = async (phone = randomPhone(), name = 'Cliente Teste') => ({ phone, ...ok(await call(game('/plays'), { method: 'POST', body: { name, phone } }), 201) });
const finish = (p, cleared, tried = Math.max(cleared, 1)) => call(game(`/plays/${p.playId}/result`), { method: 'POST', body: { token: p.token, cleared, tried, final: true } });

await check('página do jogo abre em /jogo sem login e não é o sistema', async () => {
  const res = await fetch(`${ROOT}/jogo`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('Estilingue') && html.includes('/jogo/matter.min.js') && !html.includes('<div id="root">'));
  assert.equal((await fetch(`${ROOT}/jogo/matter.min.js`)).status, 200);
});

await check('sem configuração salva, o jogo vem com os padrões e não mostra chance nem estoque', async () => {
  const pub = ok(await call(game()));
  assert.equal(pub.levels.length, 4);
  assert.equal(pub.active, true);
  assert.ok(!('chance' in pub.levels[0]) && !('stock' in pub.levels[0]));
  assert.equal(pub.gift, null);
});

await check('configuração exige permissão e valida os 4 níveis', async () => {
  assert.equal((await call('/game/settings')).status, 401);
  assert.equal((await call('/game/plays')).status, 401);
  assert.equal((await call('/game/settings', { token: owner, method: 'PUT', body: { ...settings(), levels: settings().levels.slice(0, 2) } })).status, 400);
  const saved = await save(settings());
  assert.equal(saved.levels[2].stock, 1);
  assert.equal(ok(await call(game())).levels[1].prize, 'Brinde médio');
});

await check('cadastro pede nome e celular válidos', async () => {
  assert.equal((await call(game('/plays'), { method: 'POST', body: { name: 'A', phone: randomPhone() } })).status, 400);
  assert.equal((await call(game('/plays'), { method: 'POST', body: { name: 'Ana', phone: '123' } })).status, 400);
  assert.equal((await call(`/game-play/loja-que-nao-existe/plays`, { method: 'POST', body: { name: 'Ana', phone: randomPhone() } })).status, 404);
});

let first;
await check('mesmo celular não joga duas vezes no dia; a equipe pode liberar', async () => {
  first = await start();
  const again = await call(game('/plays'), { method: 'POST', body: { name: 'Outra vez', phone: first.phone } });
  assert.equal(again.status, 409);
  assert.equal(code(again), 'GAME_ALREADY_PLAYED');
  ok(await call(`/game/plays/${first.playId}/release`, { token: owner, method: 'POST' }));
  await start(first.phone);
});

await check('resultado exige o segredo da partida e recusa vitória instantânea', async () => {
  const p = await start();
  assert.equal((await call(game(`/plays/${p.playId}/result`), { method: 'POST', body: { token: 'f'.repeat(32), cleared: 1, tried: 1, final: true } })).status, 404);
  assert.equal(code(await finish(p, 4, 4)), 'GAME_TOO_FAST');
  assert.equal((await call(game(`/plays/${p.playId}/result`), { method: 'POST', body: { token: p.token, cleared: 3, tried: 2, final: true } })).status, 400);
});

await check('quem não passa de nenhum nível não ganha nada (sem consolação)', async () => {
  const p = await start();
  const r = ok(await finish(p, 0));
  assert.equal(r.finished, true);
  assert.equal(r.prize, null);
});

let winner;
await check('leva o prêmio do nível escolhido, com código, e o sorteio acontece uma vez só', async () => {
  winner = await start(undefined, 'Maria Ganhadora');
  await age(winner.playId);
  ok(await call(game(`/plays/${winner.playId}/result`), { method: 'POST', body: { token: winner.token, cleared: 0, tried: 3, final: false } }));
  const r = ok(await finish(winner, 3, 3));
  assert.equal(r.prize.name, 'Brinde difícil');
  assert.match(r.prize.code, /^MS-[A-Z2-9]{5}$/);
  assert.equal(r.giftRequired, false);
  const again = ok(await finish(winner, 4, 4));
  assert.equal(again.prize.code, r.prize.code);
  assert.equal(again.prize.name, 'Brinde difícil');
  winner.code = r.prize.code;
});

await check('estoque acabou: o nível aparece esgotado e quem vence não leva o prêmio de outro nível', async () => {
  assert.equal(ok(await call(game(''))).levels[2].out, true);
  const p = await start();
  await age(p.playId);
  assert.equal(ok(await finish(p, 3)).prize, null);
});

await check('nível sem prêmio não dá o de outro nível; consolação entra para quem não levou', async () => {
  const s = settings({ consolation: { on: true, prize: 'Balinha', desc: '', chance: 100, stock: null } });
  s.levels[1].on = false;
  s.levels[2].prize = '';
  await save(s);
  const a = await start();
  await age(a.playId);
  assert.equal(ok(await finish(a, 3)).prize.name, 'Balinha');
  const c = await start();
  await age(c.playId);
  assert.equal(ok(await finish(c, 1)).prize.name, 'Brinde fácil');
  const b = await start();
  assert.equal(ok(await finish(b, 0)).prize.name, 'Balinha');
});

await check('chance 0 nunca dá o prêmio', async () => {
  const s = settings();
  s.levels[0].chance = 0;
  await save(s);
  const p = await start();
  await age(p.playId);
  assert.equal(ok(await finish(p, 1)).prize, null);
});

let gifted;
await check('com presente ligado, o código só aparece depois de indicar alguém', async () => {
  await save(settings({ gift: { on: true, prize: 'Shake de presente', desc: 'Para tomar na loja', stock: 2 } }));
  assert.deepEqual(ok(await call(game())).gift, { prize: 'Shake de presente', desc: 'Para tomar na loja' });
  gifted = await start(undefined, 'Paula Presenteia');
  await age(gifted.playId);
  const r = ok(await finish(gifted, 1));
  assert.equal(r.prize.name, 'Brinde fácil');
  assert.equal(r.prize.code, null);
  assert.equal(r.giftRequired, true);
  const send = (body) => call(game(`/plays/${gifted.playId}/gift`), { method: 'POST', body: { token: gifted.token, ...body } });
  assert.equal(code(await send({ name: 'Eu mesma', phone: gifted.phone })), 'GAME_GIFT_SELF');
  assert.equal((await send({ name: 'Amiga', phone: '12' })).status, 400);
  gifted.friend = randomPhone();
  const done = ok(await send({ name: 'Amiga Sortuda', phone: gifted.friend }));
  assert.match(done.prize.code, /^MS-/);
  assert.equal(done.giftRequired, false);
  assert.equal(done.gift.prize, 'Shake de presente');
  assert.match(done.gift.code, /^PR-[A-Z2-9]{5}$/);
  // Tocar de novo não cria outro presente.
  const twice = ok(await send({ name: 'Outra Pessoa', phone: randomPhone() }));
  assert.equal(twice.gift.code, done.gift.code);
  gifted.giftCode = done.gift.code;
});

await check('a mesma pessoa não acumula dois presentes; sem estoque, o código sai direto', async () => {
  const p = await start();
  await age(p.playId);
  ok(await finish(p, 1));
  const taken = await call(game(`/plays/${p.playId}/gift`), { method: 'POST', body: { token: p.token, name: 'Amiga Sortuda', phone: gifted.friend } });
  assert.equal(code(taken), 'GAME_GIFT_TAKEN');
  ok(await call(game(`/plays/${p.playId}/gift`), { method: 'POST', body: { token: p.token, name: 'Segunda Amiga', phone: randomPhone() } }));
  // Estoque do presente era 2: acabou.
  assert.equal(ok(await call(game())).gift, null);
  const q = await start();
  await age(q.playId);
  const r = ok(await finish(q, 1));
  assert.equal(r.giftRequired, false);
  assert.match(r.prize.code, /^MS-/);
});

await check('painel da equipe: números, busca por código e entrega do prêmio e do presente', async () => {
  const all = ok(await call('/game/plays', { token: owner }));
  assert.ok(all.totals.signups >= 10 && all.totals.prizes >= 5);
  assert.equal(all.totals.gifts, 2);
  assert.ok(all.levels[0].tried >= all.levels[0].passed && all.levels[0].passed >= 5);
  assert.equal(all.giftsGiven, 2);
  const found = ok(await call(`/game/plays?q=${winner.code}`, { token: owner }));
  assert.equal(found.plays.length, 1);
  assert.equal(found.plays[0].name, 'Maria Ganhadora');
  assert.equal(found.plays[0].levelCleared, 3);
  const row = ok(await call(`/game/plays/${winner.playId}/redeem`, { token: owner, method: 'POST', body: { redeemed: true } }));
  assert.ok(row.redeemedAt);
  assert.equal(code(await call(`/game/plays/${winner.playId}/redeem`, { token: owner, method: 'POST', body: { redeemed: true } })), 'GAME_ALREADY_REDEEMED');
  ok(await call(`/game/plays/${winner.playId}/redeem`, { token: owner, method: 'POST', body: { redeemed: false } }));
  const gifts = ok(await call(`/game/plays?q=${gifted.giftCode}`, { token: owner })).gifts;
  assert.equal(gifts.length, 1);
  assert.equal(gifts[0].fromName, 'Paula Presenteia');
  assert.ok(ok(await call(`/game/gifts/${gifts[0].id}/redeem`, { token: owner, method: 'POST', body: { redeemed: true } })).redeemedAt);
  const byName = ok(await call(`/game/plays?q=Paula`, { token: owner })).plays;
  assert.equal(byName[0].giftTo, 'Amiga Sortuda');
});

await check('prêmio vencido não pode ser entregue', async () => {
  await db.query(`UPDATE game_play SET valid_until = now() - interval '1 day' WHERE id = $1`, [winner.playId]);
  assert.equal(code(await call(`/game/plays/${winner.playId}/redeem`, { token: owner, method: 'POST', body: { redeemed: true } })), 'GAME_PRIZE_EXPIRED');
});

await check('jogo fechado não aceita cadastro; "1 vez só" vale para sempre', async () => {
  await save(settings({ active: false }));
  assert.equal(ok(await call(game())).active, false);
  assert.equal(code(await call(game('/plays'), { method: 'POST', body: { name: 'Ana', phone: randomPhone() } })), 'GAME_CLOSED');
  await save(settings({ limit: 'unica' }));
  const p = await start();
  await db.query(`UPDATE game_play SET created_at = now() - interval '40 days' WHERE id = $1`, [p.playId]);
  assert.equal(code(await call(game('/plays'), { method: 'POST', body: { name: 'Ana', phone: p.phone } })), 'GAME_ALREADY_PLAYED');
  await save(settings({ limit: 'livre' }));
  await start(p.phone);
});

// Deixa o banco como estava para os outros testes e para quem roda de novo.
await db.query(`DELETE FROM game_gift WHERE tenant_id = $1`, [tenantId]);
await db.query(`DELETE FROM game_play WHERE tenant_id = $1`, [tenantId]);
await db.query(`DELETE FROM game_settings WHERE tenant_id = $1`, [tenantId]);
await db.end();
console.log(`\n${passed} verificações passaram.`);
