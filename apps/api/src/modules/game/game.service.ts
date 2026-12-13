import { randomBytes, randomInt } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  GAME_DEFAULTS,
  GAME_LEVELS,
  gamePrizeKey,
  gameSettingsSchema,
  pickGamePrize,
  todayBR,
  type GameGift,
  type GameGiftInput,
  type GameOverview,
  type GamePlay,
  type GamePublic,
  type GameResult,
  type GameResultInput,
  type GameSettings,
  type GameStartInput,
  type GameStartResult,
  type GameInviteInput,
  normalizeText,
} from '@mercearia/contracts';
import { FunnelService } from '../funnel/funnel.service';
import { WhatsappSender } from '../notify/whatsapp.sender';
import { AuditService } from '../../common/audit.service';
import { ConflictError, DomainError, NotFoundError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';

/** Sem 0/O/1/I/L, como o código do cartão de membro: fácil de ler e de digitar no caixa. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = (prefix: 'MS' | 'PR') => `${prefix}-${Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`;
/** Ninguém vence um nível em menos tempo que isto; resultado mais rápido é recusado. */
const MIN_SECONDS_TO_WIN = 4;
const OLD_PITCH = 'Passe de nível derrubando os gulosos. Quanto mais longe você for, melhor o prêmio.';
/** Cadastros por IP a cada 10 minutos (o aparelho do balcão e o wi-fi da loja dividem o IP). */
const STARTS_PER_WINDOW = 40;
const WINDOW_MS = 10 * 60_000;

interface GameTenant {
  tenantId: string;
  storeName: string;
  phone: string | null;
}

type PlayRow = Prisma.GamePlayGetPayload<object>;
type GiftRow = Prisma.GameGiftGetPayload<object>;
type Db = Pick<PrismaService, 'gameSettings' | 'gamePlay' | 'gameGift'>;

/**
 * Jogo do estilingue. As rotas da página (/jogo) são públicas e não têm
 * contexto de requisição: tudo aqui filtra pela organização do slug.
 */
@Injectable()
export class GameService {
  private readonly log = new Logger(GameService.name);
  private readonly tenants = new Map<string, { at: number; value: GameTenant }>();
  private readonly starts = new Map<string, { count: number; first: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly funil: FunnelService,
    private readonly zap: WhatsappSender,
  ) {}

  private async tenant(slug: string): Promise<GameTenant> {
    const key = String(slug).toLowerCase();
    const cached = this.tenants.get(key);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    if (!/^[a-z0-9-]{2,60}$/.test(key)) throw new NotFoundError('loja');
    const tenant = await this.prisma.tenant.findUnique({ where: { slug: key } });
    if (!tenant || tenant.status !== 'active') throw new NotFoundError('loja');
    const store = await this.prisma.store.findFirst({ where: { tenantId: tenant.id, active: true }, orderBy: { createdAt: 'asc' }, select: { name: true, phone: true } });
    const value: GameTenant = { tenantId: tenant.id, storeName: store?.name ?? tenant.name, phone: store?.phone ?? null };
    this.tenants.set(key, { at: Date.now(), value });
    return value;
  }

  private async settingsOf(tenantId: string, db: Pick<Db, 'gameSettings'> = this.prisma): Promise<GameSettings> {
    const row = await db.gameSettings.findUnique({ where: { tenantId } });
    const parsed = row ? gameSettingsSchema.safeParse(row.config) : null;
    if (!parsed?.success) return GAME_DEFAULTS;
    // Chamada antiga (de quando os níveis eram em sequência) vira a atual.
    return parsed.data.pitch === OLD_PITCH ? { ...parsed.data, pitch: GAME_DEFAULTS.pitch } : parsed.data;
  }

  // ---------------------------------------------------------------- página do jogo (pública)

  async publicConfig(slug: string): Promise<GamePublic> {
    const t = await this.tenant(slug);
    const s = await this.settingsOf(t.tenantId);
    const given = await this.given(t.tenantId, s);
    return {
      storeName: t.storeName,
      storePhone: t.phone,
      active: s.active,
      pitch: s.pitch,
      consent: s.consent,
      showPrizes: s.showPrizes,
      noPrizeMsg: s.noPrizeMsg,
      levels: s.levels.map((l, i) => ({ on: l.on, shots: l.shots, aim: l.aim, prize: l.prize, desc: l.desc, out: l.stock != null && (given[gamePrizeKey(i)] ?? 0) >= l.stock })),
      gift: (await this.giftAvailable(t.tenantId, s)) ? { prize: s.gift.prize, desc: s.gift.desc } : null,
    };
  }

  async start(slug: string, input: GameStartInput, ip: string): Promise<GameStartResult> {
    const t = await this.tenant(slug);
    const s = await this.settingsOf(t.tenantId);
    if (!s.active || !s.levels.some((l) => l.on)) throw new DomainError('GAME_CLOSED', 'O jogo está fechado no momento.');
    this.throttle(ip);
    if (s.limit !== 'livre') {
      const since = s.limit === 'dia' ? new Date(`${todayBR()}T03:00:00Z`) : undefined;
      const played = await this.prisma.gamePlay.count({ where: { tenantId: t.tenantId, phone: input.phone, releasedAt: null, ...(since ? { createdAt: { gte: since } } : {}) } });
      if (played) throw new ConflictError('GAME_ALREADY_PLAYED', s.limit === 'dia' ? 'Este telefone já jogou hoje. Volte amanhã!' : 'Este telefone já participou da promoção.');
    }
    const play = await this.prisma.gamePlay.create({ data: { tenantId: t.tenantId, name: input.name, phone: input.phone, token: randomBytes(16).toString('hex'), ip } });
    void this.contato(t.tenantId, input.name, input.phone, 'Jogou o Jogo do Estilingue.');
    return { playId: play.id, token: play.token };
  }

  /** Resultado de um nível (`final: false`) ou da partida (`final: true`, que sorteia o prêmio uma única vez). */
  async result(slug: string, playId: string, input: GameResultInput): Promise<GameResult> {
    const t = await this.tenant(slug);
    const play = await this.prisma.gamePlay.findFirst({ where: { id: playId, tenantId: t.tenantId, token: input.token } });
    if (!play) throw new NotFoundError('partida');
    if (play.finishedAt) return this.toResult(play);
    const cleared = input.cleared;
    const tried = input.tried;
    if (cleared > 0 && Date.now() - play.createdAt.getTime() < MIN_SECONDS_TO_WIN * 1000) throw new DomainError('GAME_TOO_FAST', 'Resultado recusado.');
    if (!input.final) {
      await this.prisma.gamePlay.updateMany({ where: { id: play.id, finishedAt: null }, data: { levelCleared: cleared, levelTried: tried } });
      return { finished: false, prize: null, giftRequired: false, gift: null };
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const fim = await this.finish(t.tenantId, play.id, cleared, tried);
        if (fim.code && fim.prizeName) void this.contato(t.tenantId, fim.name, fim.phone, `Ganhou no Jogo do Estilingue: ${fim.prizeName} (código ${fim.code}).`);
        return this.toResult(fim);
      } catch (e) {
        // Código repetido (raro): sorteia outro.
        if (attempt < 4 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
  }

  private finish(tenantId: string, playId: string, cleared: number, tried: number): Promise<PlayRow> {
    return this.prisma.$transaction(async (tx) => {
      // Um sorteio por vez na loja: o estoque do prêmio não estoura com dois finais ao mesmo tempo.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`game:${tenantId}`}))`;
      const current = await tx.gamePlay.findFirst({ where: { id: playId, tenantId } });
      if (!current) throw new NotFoundError('partida');
      if (current.finishedAt) return current;
      const settings = await this.settingsOf(tenantId, tx);
      const pick = pickGamePrize(settings, cleared, await this.given(tenantId, settings, tx));
      const now = new Date();
      return tx.gamePlay.update({
        where: { id: playId },
        data: {
          levelCleared: cleared,
          levelTried: tried,
          finishedAt: now,
          ...(pick
            ? { prizeKey: pick.key, prizeName: pick.name, prizeDesc: pick.desc, code: newCode('MS'), validUntil: new Date(now.getTime() + settings.validDays * 86_400_000), giftRequired: await this.giftAvailable(tenantId, settings, tx) }
            : {}),
        },
      });
    });
  }

  /** Quantos de cada prêmio já saíram. Trocar o nome do prêmio recomeça a contagem. */
  private async given(tenantId: string, settings: GameSettings, db: Pick<Db, 'gamePlay'> = this.prisma): Promise<Record<string, number>> {
    const rows = await db.gamePlay.groupBy({ by: ['prizeKey', 'prizeName'], where: { tenantId, prizeKey: { not: null } }, _count: { _all: true } });
    const current = new Map<string, string>([...settings.levels.map((l, i) => [gamePrizeKey(i), l.prize] as [string, string]), [gamePrizeKey(null), settings.consolation.prize]]);
    const out: Record<string, number> = {};
    for (const r of rows) if (r.prizeKey && current.get(r.prizeKey) === r.prizeName) out[r.prizeKey] = r._count._all;
    return out;
  }

  /** O código do prêmio só sai depois do presente, quando a partida pedia um. */
  private async toResult(play: PlayRow): Promise<GameResult> {
    if (!play.code || !play.prizeName || !play.validUntil) return { finished: true, prize: null, giftRequired: false, gift: null };
    const gift = play.giftRequired ? await this.prisma.gameGift.findUnique({ where: { playId: play.id } }) : null;
    const hidden = play.giftRequired && !gift;
    return {
      finished: true,
      prize: { name: play.prizeName, desc: play.prizeDesc ?? '', code: hidden ? null : play.code, validUntil: play.validUntil.toISOString() },
      giftRequired: hidden,
      gift: gift ? { name: gift.name, phone: gift.phone, prize: gift.prizeName, desc: gift.prizeDesc ?? '', code: gift.code, validUntil: gift.validUntil.toISOString() } : null,
    };
  }

  /** Há presente para mandar? (ligado, com nome e com estoque) */
  private async giftAvailable(tenantId: string, settings: GameSettings, db: Db = this.prisma): Promise<boolean> {
    const g = settings.gift;
    if (!g.on || !g.prize) return false;
    return g.stock == null || (await db.gameGift.count({ where: { tenantId, prizeName: g.prize } })) < g.stock;
  }

  /** A ganhadora indica quem recebe o presente; só então o código do prêmio dela aparece. */
  async gift(slug: string, playId: string, input: GameGiftInput): Promise<GameResult> {
    const t = await this.tenant(slug);
    const play = await this.prisma.gamePlay.findFirst({ where: { id: playId, tenantId: t.tenantId, token: input.token } });
    if (!play) throw new NotFoundError('partida');
    if (!play.finishedAt || !play.code) throw new DomainError('GAME_NO_PRIZE', 'Esta partida não ganhou prêmio.');
    if (!play.giftRequired) return this.toResult(play);
    if (input.phone === play.phone) throw new DomainError('GAME_GIFT_SELF', 'O presente é para outra pessoa: digite o celular dela, não o seu.');
    let criado: GiftRow | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`game:${t.tenantId}`}))`;
        if (await tx.gameGift.count({ where: { playId } })) return;
        const settings = await this.settingsOf(t.tenantId, tx);
        // O presente acabou (ou foi desligado) depois da partida: o código sai sem presente.
        if (!(await this.giftAvailable(t.tenantId, settings, tx))) {
          await tx.gamePlay.update({ where: { id: playId }, data: { giftRequired: false } });
          return;
        }
        const now = new Date();
        const waiting = await tx.gameGift.count({ where: { tenantId: t.tenantId, phone: input.phone, redeemedAt: null, validUntil: { gt: now } } });
        if (waiting) throw new ConflictError('GAME_GIFT_TAKEN', 'Essa pessoa já tem um presente esperando por ela. Escolha outra pessoa.');
        criado = await tx.gameGift.create({
          data: { tenantId: t.tenantId, playId, fromName: play.name, name: input.name, phone: input.phone, prizeName: settings.gift.prize, prizeDesc: settings.gift.desc || null, code: newCode('PR'), validUntil: new Date(now.getTime() + settings.validDays * 86_400_000) },
        });
      });
    } catch (e) {
      // Código repetido (raro): a pessoa toca de novo e sai outro. Dois toques ao mesmo tempo: vale o primeiro.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      if (!(await this.prisma.gameGift.count({ where: { playId } }))) throw new ConflictError('GAME_RETRY', 'Não deu certo. Toque de novo.');
    }
    if (criado) void this.avisarPresente(t, criado);
    return this.toResult((await this.prisma.gamePlay.findFirst({ where: { id: playId, tenantId: t.tenantId } })) ?? play);
  }

  // ---------------------------------------------------------------- cadastro, funil e WhatsApp

  private base() {
    return (process.env.PUBLIC_URL || 'https://mercearia.wideic.com').replace(/\/$/, '');
  }

  /** Quem joga ou é indicado vira cliente (ou se une à que já existe pelo celular) e entra/atualiza o card no funil. */
  private async contato(tenantId: string, name: string, phone: string, texto: string): Promise<void> {
    try {
      const fim = phone.replace(/\D/g, '').slice(-8);
      let cliente = await this.prisma.customer.findFirst({ where: { tenantId, phone: { endsWith: fim } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
      if (!cliente) {
        cliente = await this.prisma.customer.create({
          data: { tenantId, name, phone, allowWhatsapp: true, origin: { source: 'jogo' }, notes: 'Cadastro pelo Jogo do Estilingue.', searchText: normalizeText(`${name} ${phone}`) },
          select: { id: true, name: true },
        });
      }
      await this.funil.vincularContato(tenantId, { name: cliente.name || name, phone, customerId: cliente.id, source: 'jogo', texto });
    } catch (e) {
      this.log.warn(`Jogo: não consegui cadastrar ${phone}: ${(e as Error).message}`);
    }
  }

  /** O indicado recebe no WhatsApp o presente, o código e o link da loja online. */
  private async avisarPresente(t: GameTenant, g: GiftRow): Promise<void> {
    await this.contato(t.tenantId, g.name, g.phone, `Ganhou um presente no Jogo do Estilingue, indicado(a) por ${g.fromName}: ${g.prizeName} (código ${g.code}).`);
    const validade = g.validUntil.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const texto = [
      `Oi, ${g.name.split(' ')[0]}! 🎁`,
      '',
      `${g.fromName} jogou o Jogo do Estilingue da ${t.storeName} e escolheu você para ganhar um presente: *${g.prizeName}*${g.prizeDesc ? ` (${g.prizeDesc})` : ''}.`,
      '',
      `Seu código: *${g.code}*`,
      `Válido até ${validade}. É só mostrar este código no caixa da loja.`,
      '',
      `Aproveite e conheça a nossa loja online: ${this.base()}/loja 💚`,
    ].join('\n');
    const r = await this.zap.sendText(g.phone, texto, { tenantId: t.tenantId, author: 'sistema' }).catch((e) => ({ ok: false as const, reason: (e as Error).message, retry: false }));
    if (!r.ok) this.log.warn(`Jogo: presente ${g.code} não foi pelo WhatsApp: ${r.ok ? '' : r.reason}`);
  }

  /** A equipe manda o jogo para o WhatsApp de alguém: já fica cadastrada e o link abre com nome e celular preenchidos. */
  async invite(ctx: RequestContext, input: GameInviteInput) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { slug: true, name: true } });
    const store = await this.prisma.store.findFirst({ where: { tenantId: ctx.tenantId, active: true }, orderBy: { createdAt: 'asc' }, select: { name: true } });
    const s = await this.settingsOf(ctx.tenantId);
    if (!s.active) throw new DomainError('GAME_CLOSED', 'O jogo está fechado. Abra o jogo em "Níveis e prêmios" antes de mandar.');
    await this.contato(ctx.tenantId, input.name, input.phone, 'Recebeu o convite do Jogo do Estilingue pelo WhatsApp.');
    const params = new URLSearchParams({ n: input.name, t: input.phone.replace(/^55/, '') });
    if (tenant?.slug && tenant.slug !== 'mercearia-saudavel') params.set('loja', tenant.slug);
    const link = `${this.base()}/jogo/?${params.toString()}`;
    const texto = [
      `Oi, ${input.name.split(' ')[0]}! 🎯`,
      '',
      `A ${store?.name ?? tenant?.name ?? 'loja'} te convidou para o *Jogo do Estilingue*: derrube os gulosos e ganhe prêmios para retirar na loja.`,
      '',
      `Jogue aqui: ${link}`,
    ].join('\n');
    const r = await this.zap.sendText(input.phone, texto, { tenantId: ctx.tenantId, userId: ctx.userId, author: 'sistema' });
    if (!r.ok) throw new DomainError('GAME_INVITE_FAILED', `Não consegui mandar pelo WhatsApp: ${r.reason}.`);
    await this.audit.record(ctx, 'game.invite', 'game', ctx.tenantId, { phone: input.phone });
    return { ok: true, link };
  }

  private throttle(ip: string, now = Date.now()): void {
    const row = this.starts.get(ip);
    const next = !row || now - row.first > WINDOW_MS ? { count: 1, first: now } : { ...row, count: row.count + 1 };
    this.starts.set(ip, next);
    if (this.starts.size > 10_000) for (const [key, v] of this.starts) if (now - v.first > WINDOW_MS) this.starts.delete(key);
    if (next.count > STARTS_PER_WINDOW) throw new DomainError('GAME_THROTTLED', 'Muitas partidas seguidas neste aparelho. Espere alguns minutos.', undefined, 429);
  }

  // ---------------------------------------------------------------- equipe

  settings(ctx: RequestContext): Promise<GameSettings> {
    return this.settingsOf(ctx.tenantId);
  }

  async saveSettings(ctx: RequestContext, input: GameSettings): Promise<GameSettings> {
    const config = input as unknown as Prisma.InputJsonValue;
    await this.prisma.gameSettings.upsert({ where: { tenantId: ctx.tenantId }, create: { tenantId: ctx.tenantId, config }, update: { config } });
    await this.audit.record(ctx, 'game.settings', 'game_settings', ctx.tenantId, { active: input.active, limit: input.limit, prizes: input.levels.map((l) => l.prize), gift: input.gift.on ? input.gift.prize : null });
    return input;
  }

  async overview(ctx: RequestContext, search?: string): Promise<GameOverview> {
    const tenantId = ctx.tenantId;
    const q = (search ?? '').trim().slice(0, 60);
    const digits = q.replace(/\D/g, '');
    const where: Prisma.GamePlayWhereInput = {
      tenantId,
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q.toUpperCase() } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : {}),
    };
    const count = (extra: Prisma.GamePlayWhereInput) => this.prisma.gamePlay.count({ where: { tenantId, ...extra } });
    const giftWhere: Prisma.GameGiftWhereInput = {
      tenantId,
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { fromName: { contains: q, mode: 'insensitive' } }, { code: { contains: q.toUpperCase() } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : {}),
    };
    const [gifts, giftTotal, giftsRedeemed, plays, signups, finished, prizes, redeemed, settings, ...perLevel] = await Promise.all([
      this.prisma.gameGift.findMany({ where: giftWhere, orderBy: { createdAt: 'desc' }, take: 300 }),
      this.prisma.gameGift.count({ where: { tenantId } }),
      this.prisma.gameGift.count({ where: { tenantId, redeemedAt: { not: null } } }),
      this.prisma.gamePlay.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 }),
      count({}),
      count({ finishedAt: { not: null } }),
      count({ code: { not: null } }),
      count({ redeemedAt: { not: null } }),
      this.settingsOf(tenantId),
      ...GAME_LEVELS.flatMap((_, i) => [count({ levelTried: i + 1 }), count({ levelCleared: i + 1 })]),
    ]);
    const sent = await this.prisma.gameGift.findMany({ where: { tenantId, playId: { in: plays.filter((p) => p.giftRequired).map((p) => p.id) } }, select: { playId: true, name: true } });
    const giftTo = new Map(sent.map((g) => [g.playId, g.name]));
    return {
      totals: { signups, finished, prizes, redeemed, gifts: giftTotal, giftsRedeemed },
      levels: GAME_LEVELS.map((_, i) => ({ tried: perLevel[i * 2] ?? 0, passed: perLevel[i * 2 + 1] ?? 0 })),
      given: await this.given(tenantId, settings),
      plays: plays.map((p) => this.toPlay(p, giftTo.get(p.id) ?? null)),
      gifts: gifts.map((g) => this.toGift(g)),
      giftsGiven: settings.gift.prize ? await this.prisma.gameGift.count({ where: { tenantId, prizeName: settings.gift.prize } }) : 0,
    };
  }

  /** O caixa entregou o prêmio (ou desfaz a marcação). */
  async redeem(ctx: RequestContext, id: string, redeemed: boolean): Promise<GamePlay> {
    const play = await this.prisma.gamePlay.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!play) throw new NotFoundError('partida', id);
    if (!play.code) throw new DomainError('GAME_NO_PRIZE', 'Esta partida não ganhou prêmio.');
    if (redeemed && play.redeemedAt) throw new ConflictError('GAME_ALREADY_REDEEMED', 'Este prêmio já foi entregue.');
    if (redeemed && play.validUntil && play.validUntil.getTime() < Date.now()) throw new DomainError('GAME_PRIZE_EXPIRED', 'O prazo deste prêmio já venceu.');
    const row = await this.prisma.gamePlay.update({ where: { id }, data: redeemed ? { redeemedAt: new Date(), redeemedById: ctx.userId } : { redeemedAt: null, redeemedById: null } });
    await this.audit.record(ctx, redeemed ? 'game.redeem' : 'game.unredeem', 'game_play', id, { code: play.code, prize: play.prizeName });
    return this.toPlay(row, (await this.prisma.gameGift.findUnique({ where: { playId: id }, select: { name: true } }))?.name ?? null);
  }

  /** O caixa entregou o presente para a pessoa indicada (ou desfaz a marcação). */
  async redeemGift(ctx: RequestContext, id: string, redeemed: boolean): Promise<GameGift> {
    const gift = await this.prisma.gameGift.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!gift) throw new NotFoundError('presente', id);
    if (redeemed && gift.redeemedAt) throw new ConflictError('GAME_ALREADY_REDEEMED', 'Este presente já foi entregue.');
    if (redeemed && gift.validUntil.getTime() < Date.now()) throw new DomainError('GAME_PRIZE_EXPIRED', 'O prazo deste presente já venceu.');
    const row = await this.prisma.gameGift.update({ where: { id }, data: redeemed ? { redeemedAt: new Date(), redeemedById: ctx.userId } : { redeemedAt: null, redeemedById: null } });
    await this.audit.record(ctx, redeemed ? 'game.gift.redeem' : 'game.gift.unredeem', 'game_gift', id, { code: gift.code, prize: gift.prizeName });
    return this.toGift(row);
  }

  /** Libera o celular para jogar de novo (a partida deixa de contar no limite). */
  async release(ctx: RequestContext, id: string): Promise<GamePlay> {
    const changed = await this.prisma.gamePlay.updateMany({ where: { id, tenantId: ctx.tenantId, releasedAt: null }, data: { releasedAt: new Date() } });
    const row = await this.prisma.gamePlay.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!row) throw new NotFoundError('partida', id);
    if (changed.count) await this.audit.record(ctx, 'game.release', 'game_play', id, { phone: row.phone });
    return this.toPlay(row, (await this.prisma.gameGift.findUnique({ where: { playId: id }, select: { name: true } }))?.name ?? null);
  }

  private toPlay(p: PlayRow, giftTo: string | null): GamePlay {
    return {
      id: p.id,
      name: p.name,
      phone: p.phone,
      createdAt: p.createdAt.toISOString(),
      finished: Boolean(p.finishedAt),
      levelCleared: p.levelCleared,
      levelTried: p.levelTried,
      prizeName: p.prizeName,
      code: p.code,
      validUntil: p.validUntil?.toISOString() ?? null,
      redeemedAt: p.redeemedAt?.toISOString() ?? null,
      released: Boolean(p.releasedAt),
      giftPending: p.giftRequired && !giftTo,
      giftTo,
    };
  }

  private toGift(g: GiftRow): GameGift {
    return { id: g.id, name: g.name, phone: g.phone, fromName: g.fromName, prizeName: g.prizeName, code: g.code, createdAt: g.createdAt.toISOString(), validUntil: g.validUntil.toISOString(), redeemedAt: g.redeemedAt?.toISOString() ?? null };
  }
}
