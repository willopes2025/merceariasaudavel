import { z } from 'zod';
import { normalizePhone } from './br';

/**
 * Jogo do estilingue (página pública em /jogo): a cliente dá nome e celular,
 * escolhe um dos 4 níveis pelo prêmio que quer e leva esse prêmio se vencer.
 * Prêmio, estoque, chance e limite por celular são sempre decididos no servidor.
 */

export const GAME_LEVELS = ['Fácil', 'Médio', 'Difícil', 'Muito difícil'] as const;
export const GAME_AIMS = { completa: 'Completa', curta: 'Curta', nenhuma: 'Sem mira' } as const;
export type GameAim = keyof typeof GAME_AIMS;
export const GAME_LIMITS = { dia: '1 vez por dia', unica: '1 vez só', livre: 'Sem limite' } as const;
export type GameLimit = keyof typeof GAME_LIMITS;

const prizeShape = {
  on: z.boolean().default(true),
  prize: z.string().trim().max(60).default(''),
  desc: z.string().trim().max(100).default(''),
  /** Chance de levar, em %, para quem alcançou o prêmio. 100 = garantido. */
  chance: z.coerce.number().min(0).max(100).default(100),
  /** Quantos podem sair no total. Vazio = sem limite. */
  stock: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().int().min(0).nullable()).default(null),
};
const prizeSchema = z.object(prizeShape);
const levelSchema = z.object({
  ...prizeShape,
  shots: z.coerce.number().int().min(1).max(5).default(3),
  aim: z.enum(Object.keys(GAME_AIMS) as [GameAim, ...GameAim[]]).default('completa'),
});

export const gameSettingsSchema = z.object({
  /** Desligado: a página avisa que o jogo está fechado e ninguém se cadastra. */
  active: z.boolean().default(true),
  pitch: z.string().trim().max(140).default(''),
  consent: z.string().trim().max(200).default(''),
  limit: z.enum(Object.keys(GAME_LIMITS) as [GameLimit, ...GameLimit[]]).default('dia'),
  validDays: z.coerce.number().int().min(1).max(365).default(7),
  showPrizes: z.boolean().default(true),
  noPrizeMsg: z.string().trim().max(120).default(''),
  levels: z.array(levelSchema).length(GAME_LEVELS.length),
  consolation: prizeSchema,
  /**
   * Presente para outra pessoa: quem ganha um prêmio só vê o código depois de
   * indicar nome e celular de alguém, que recebe este presente (com código próprio).
   */
  gift: z.object({ on: prizeShape.on, prize: prizeShape.prize, desc: prizeShape.desc, stock: prizeShape.stock }).default({ on: false, prize: '', desc: '', stock: null }),
});
export type GameSettings = z.infer<typeof gameSettingsSchema>;
export type GameSettingsInput = z.input<typeof gameSettingsSchema>;

export const GAME_DEFAULTS: GameSettings = {
  active: true,
  pitch: 'Escolha o nível pelo prêmio que você quer e derrube os gulosos.',
  consent: 'Ao jogar, você aceita receber novidades da loja pelo WhatsApp.',
  limit: 'dia',
  validDays: 7,
  showPrizes: true,
  noPrizeMsg: 'Não foi dessa vez. Volte e tente de novo!',
  levels: [
    { on: true, shots: 3, aim: 'completa', prize: '', desc: '', chance: 100, stock: null },
    { on: true, shots: 3, aim: 'completa', prize: '', desc: '', chance: 100, stock: null },
    { on: true, shots: 3, aim: 'curta', prize: '', desc: '', chance: 100, stock: null },
    { on: true, shots: 3, aim: 'nenhuma', prize: '', desc: '', chance: 100, stock: null },
  ],
  consolation: { on: false, prize: '', desc: '', chance: 100, stock: null },
  gift: { on: false, prize: '', desc: '', stock: null },
};

/** Chave do prêmio de cada nível (L1..L4) e do de consolação (L0). */
export const gamePrizeKey = (levelIndex: number | null) => (levelIndex == null ? 'L0' : `L${levelIndex + 1}`);

export interface GamePrizePick {
  key: string;
  name: string;
  desc: string;
}

/**
 * Prêmio de quem venceu até o nível `cleared` (0 = nenhum): o do nível mais alto
 * vencido; se ele estiver sem estoque ou não passar na chance, tenta o de baixo;
 * por último, o de consolação. `given` = quantos de cada chave já saíram.
 */
export function pickGamePrize(settings: GameSettings, cleared: number, given: Record<string, number>, random: () => number = Math.random): GamePrizePick | null {
  const ok = (p: { on: boolean; prize: string; chance: number; stock: number | null }, key: string) =>
    p.on && p.prize !== '' && (p.stock == null || (given[key] ?? 0) < p.stock) && random() * 100 < p.chance;
  const level = cleared > 0 ? settings.levels[cleared - 1] : undefined;
  if (level && ok(level, gamePrizeKey(cleared - 1))) return { key: gamePrizeKey(cleared - 1), name: level.prize, desc: level.desc };
  const c = settings.consolation;
  return ok(c, gamePrizeKey(null)) ? { key: gamePrizeKey(null), name: c.prize, desc: c.desc } : null;
}

/** O que a página do jogo recebe: nada de chance nem de estoque. */
export interface GamePublic {
  storeName: string;
  storePhone: string | null;
  active: boolean;
  pitch: string;
  consent: string;
  showPrizes: boolean;
  noPrizeMsg: string;
  levels: Array<{ on: boolean; shots: number; aim: GameAim; prize: string; desc: string; /** Prêmio sem estoque. */ out: boolean }>;
  /** Presente que a ganhadora manda para alguém (vazio = não tem). */
  gift: { prize: string; desc: string } | null;
}

export const gameStartSchema = z.object({
  name: z.string().trim().min(2, 'Escreva seu nome').max(60),
  phone: z
    .string()
    .trim()
    .max(30)
    .transform((v, ctx) => {
      const n = normalizePhone(v);
      if (!n) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Digite seu WhatsApp com DDD' });
        return z.NEVER;
      }
      return n;
    }),
});
export type GameStartInput = z.infer<typeof gameStartSchema>;
export interface GameStartResult {
  playId: string;
  token: string;
}

export const gameResultSchema = z
  .object({
    token: z.string().regex(/^[a-f0-9]{32}$/),
    /** `tried` = nível que a cliente escolheu; `cleared` = o mesmo nível se venceu, 0 se não. */
    cleared: z.number().int().min(0).max(GAME_LEVELS.length),
    tried: z.number().int().min(1).max(GAME_LEVELS.length),
    /** A partida acabou: o servidor sorteia o prêmio e fecha. */
    final: z.boolean(),
  })
  .refine((d) => d.cleared === 0 || d.cleared === d.tried, { message: 'Resultado inválido', path: ['cleared'] });
export type GameResultInput = z.infer<typeof gameResultSchema>;
export interface GameResult {
  finished: boolean;
  /** `code` vem vazio enquanto falta mandar o presente (`giftRequired`). */
  prize: { name: string; desc: string; code: string | null; validUntil: string } | null;
  /** Falta indicar quem recebe o presente para o código aparecer. */
  giftRequired: boolean;
  /** Presente já mandado nesta partida. */
  gift: { name: string; phone: string; prize: string; desc: string; code: string; validUntil: string } | null;
}

const gamePhone = (message: string) =>
  z
    .string()
    .trim()
    .max(30)
    .transform((v, ctx) => {
      const n = normalizePhone(v);
      if (!n) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message });
        return z.NEVER;
      }
      return n;
    });

/** Quem recebe o presente. */
export const gameGiftSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{32}$/),
  name: z.string().trim().min(2, 'Escreva o nome de quem vai ganhar').max(60),
  phone: gamePhone('Digite o WhatsApp da pessoa com DDD'),
});
export type GameGiftInput = z.infer<typeof gameGiftSchema>;

export const gameRedeemSchema = z.object({ redeemed: z.boolean() });
export type GameRedeemInput = z.infer<typeof gameRedeemSchema>;

export interface GamePlay {
  id: string;
  name: string;
  phone: string;
  createdAt: string;
  finished: boolean;
  levelCleared: number;
  levelTried: number;
  prizeName: string | null;
  code: string | null;
  validUntil: string | null;
  redeemedAt: string | null;
  /** Liberada pela equipe para jogar de novo (não conta no limite). */
  released: boolean;
  /** Ganhou prêmio, mas ainda não mandou o presente (o código não apareceu para ela). */
  giftPending: boolean;
  /** Para quem ela mandou o presente. */
  giftTo: string | null;
}

/** Presente mandado por uma ganhadora para outra pessoa. */
export interface GameGift {
  id: string;
  name: string;
  phone: string;
  fromName: string;
  prizeName: string;
  code: string;
  createdAt: string;
  validUntil: string;
  redeemedAt: string | null;
}

export interface GameOverview {
  totals: { signups: number; finished: number; prizes: number; redeemed: number; gifts: number; giftsRedeemed: number };
  /** Por nível: quantas tentaram e quantas passaram. */
  levels: Array<{ tried: number; passed: number }>;
  /** Quantos prêmios já saíram, por chave (L1..L4, L0), contando o prêmio com o nome atual. */
  given: Record<string, number>;
  plays: GamePlay[];
  gifts: GameGift[];
  /** Quantos presentes já saíram (com o nome atual do presente). */
  giftsGiven: number;
}

/** A equipe manda o jogo para o WhatsApp de alguém (pela aba do jogo no sistema). */
export const gameInviteSchema = z.object({
  name: z.string().trim().min(2, 'Escreva o nome').max(60),
  phone: gamePhone('Digite o WhatsApp com DDD'),
});
export type GameInviteInput = z.infer<typeof gameInviteSchema>;
