import { describe, expect, it } from 'vitest';
import { GAME_DEFAULTS, gameResultSchema, gameSettingsSchema, gameStartSchema, pickGamePrize, type GameSettings } from './game';

const settings = (): GameSettings => ({
  ...GAME_DEFAULTS,
  levels: GAME_DEFAULTS.levels.map((l, i) => ({ ...l, prize: `Prêmio ${i + 1}` })),
  consolation: { on: true, prize: 'Balinha', desc: '', chance: 100, stock: null },
});

describe('pickGamePrize', () => {
  it('dá o prêmio do nível mais alto vencido', () => {
    expect(pickGamePrize(settings(), 3, {})?.key).toBe('L3');
    expect(pickGamePrize(settings(), 4, {})?.name).toBe('Prêmio 4');
  });
  it('sem vencer nenhum nível, só o de consolação (se ligado)', () => {
    expect(pickGamePrize(settings(), 0, {})?.key).toBe('L0');
    const s = settings();
    s.consolation.on = false;
    expect(pickGamePrize(s, 0, {})).toBeNull();
  });
  it('sem estoque, não cai para o nível de baixo', () => {
    const s = settings();
    s.levels[2]!.stock = 2;
    expect(pickGamePrize(s, 3, { L3: 1 })?.key).toBe('L3');
    expect(pickGamePrize(s, 3, { L3: 2 })?.key).toBe('L0');
  });
  it('respeita a chance e não dá prêmio de nível desligado ou sem prêmio', () => {
    const s = settings();
    s.levels[3]!.chance = 10;
    s.consolation.on = false;
    expect(pickGamePrize(s, 4, {}, () => 0.5)).toBeNull();
    expect(pickGamePrize(s, 4, {}, () => 0.05)?.key).toBe('L4');
    s.levels[2]!.on = false;
    s.levels[1]!.prize = '';
    expect(pickGamePrize(s, 3, {})).toBeNull();
    expect(pickGamePrize(s, 2, {})).toBeNull();
    expect(pickGamePrize(s, 1, {})?.key).toBe('L1');
  });
});

describe('schemas do jogo', () => {
  it('normaliza o celular e recusa inválido', () => {
    expect(gameStartSchema.parse({ name: ' Ana ', phone: '(84) 98111-2233' })).toEqual({ name: 'Ana', phone: '5584981112233' });
    expect(gameStartSchema.safeParse({ name: 'Ana', phone: '123' }).success).toBe(false);
  });
  it('resultado: vence o nível escolhido ou nenhum', () => {
    const token = 'a'.repeat(32);
    expect(gameResultSchema.safeParse({ token, cleared: 2, tried: 1, final: true }).success).toBe(false);
    expect(gameResultSchema.safeParse({ token, cleared: 1, tried: 2, final: true }).success).toBe(false);
    expect(gameResultSchema.safeParse({ token, cleared: 0, tried: 2, final: true }).success).toBe(true);
    expect(gameResultSchema.safeParse({ token, cleared: 2, tried: 2, final: true }).success).toBe(true);
  });
  it('configuração: estoque vazio vira sem limite e exige os 4 níveis', () => {
    const parsed = gameSettingsSchema.parse({ ...settings(), levels: settings().levels.map((l) => ({ ...l, stock: '' })) });
    expect(parsed.levels[0]!.stock).toBeNull();
    expect(gameSettingsSchema.safeParse({ ...settings(), levels: settings().levels.slice(0, 3) }).success).toBe(false);
  });
});
