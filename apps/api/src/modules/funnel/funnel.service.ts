import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import {
  ETAPAS_AUTO,
  FUNIS_PADRAO,
  type DealCard,
  type CrmSummary,
  type DealCreateInput,
  type DealCustomer,
  type DealDetail,
  type DealTaskInput,
  type DealTaskRow,
  type DealUpdateInput,
  type FunnelKind,
  type FunnelRow,
  type StageSaveInput,
  normalizePhone,
} from '@mercearia/contracts';
import { AuditService } from '../../common/audit.service';
import { DomainError, NotFoundError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';
import { phoneVariants } from '../notify/whatsapp.provider';
import { computeRepurchase } from '../growth/repurchase';
import { TriggerEngine } from './trigger.engine';

const DIA = 86_400_000;
const num = (v: unknown) => Number(v ?? 0);
/** Telefone do card sempre com DDI (55...), como nas conversas e nos cadastros. */
const so = (p: string | null | undefined) => (p ? normalizePhone(p) || p.replace(/\D/g, '') || null : null);

type DealRow = Prisma.DealGetPayload<{ include: { stage: true } }>;

/** Funil do CRM: cards, etapas, tarefas e os funis que andam sozinhos (atendimento, clientes, parceiros). */
@Injectable()
export class FunnelService {
  private readonly log = new Logger('Funil');
  private rodando = false;
  /** Uma sincronização por vez (o relógio e o botão "atualizar agora" não criam o mesmo card duas vezes). */
  private fila: Promise<unknown> = Promise.resolve();

  private exclusivo<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.fila.then(fn, fn);
    this.fila = r.catch(() => undefined);
    return r;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly engine: TriggerEngine,
  ) {
    this.engine.ligar(this);
  }

  // ───────────── Instalação dos funis padrão ─────────────

  /** Cria os funis que vêm instalados (uma vez por empresa) e os gatilhos prontos, desligados. */
  async garantir(tenantId: string): Promise<void> {
    const existentes = await this.prisma.funnel.findMany({ where: { tenantId }, select: { kind: true } });
    const tem = new Set(existentes.map((f) => f.kind));
    let pos = existentes.length;
    for (const def of FUNIS_PADRAO) {
      if (tem.has(def.kind)) continue;
      const f = await this.prisma.funnel
        .create({
        data: {
          tenantId,
          name: def.name,
          kind: def.kind,
          position: ++pos,
          stages: { create: def.stages.map((s, i) => ({ tenantId, name: s.name, color: s.color, position: i + 1, outcome: s.outcome ?? 'aberta', key: s.key })) },
        },
        include: { stages: true },
      })
        // Duas telas abrindo juntas na primeira vez: a outra já instalou.
        .catch((e) => (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' ? null : Promise.reject(e)));
      if (f) await this.engine.instalarPadrao(tenantId, def.kind, f.id, f.stages);
    }
  }

  // ───────────── Leitura ─────────────

  async funis(ctx: RequestContext): Promise<FunnelRow[]> {
    await this.garantir(ctx.tenantId);
    const fs = await this.prisma.funnel.findMany({ where: { tenantId: ctx.tenantId, active: true }, include: { stages: { orderBy: { position: 'asc' } } }, orderBy: { position: 'asc' } });
    const tot = await this.prisma.deal.groupBy({ by: ['stageId'], where: { tenantId: ctx.tenantId, ...this.visiveis() }, _count: { _all: true }, _sum: { value: true } });
    const porEtapa = new Map(tot.map((t) => [t.stageId, t]));
    return fs.map((f) => ({
      id: f.id,
      name: f.name,
      kind: f.kind as FunnelKind,
      description: FUNIS_PADRAO.find((d) => d.kind === f.kind)?.description ?? null,
      stages: f.stages.map((s) => ({ id: s.id, name: s.name, color: s.color, position: s.position, outcome: s.outcome as 'aberta', key: s.key, count: porEtapa.get(s.id)?._count._all ?? 0, value: num(porEtapa.get(s.id)?._sum.value) })),
    }));
  }

  /** No quadro: os abertos e os fechados dos últimos 30 dias (os antigos ficam na busca). */
  private visiveis(): Prisma.DealWhereInput {
    return { OR: [{ status: 'aberto' }, { updatedAt: { gte: new Date(Date.now() - 30 * DIA) } }] };
  }

  async quadro(ctx: RequestContext, funnelId: string, q: { busca?: string; responsavel?: string }): Promise<DealCard[]> {
    const busca = q.busca?.trim();
    const where: Prisma.DealWhereInput = {
      tenantId: ctx.tenantId,
      funnelId,
      ...(busca ? (/^[\d\s()+-]{4,}$/.test(busca) ? { phone: { contains: busca.replace(/\D/g, '') } } : { title: { contains: busca, mode: 'insensitive' } }) : this.visiveis()),
      ...(q.responsavel === 'eu' ? { assignedTo: ctx.userId } : q.responsavel === 'ninguem' ? { assignedTo: null } : {}),
    };
    const deals = await this.prisma.deal.findMany({ where, orderBy: [{ stageEnteredAt: 'desc' }], take: 1500 });
    return this.cartoes(ctx.tenantId, deals);
  }

  private async cartoes(tenantId: string, deals: Prisma.DealGetPayload<object>[]): Promise<DealCard[]> {
    if (!deals.length) return [];
    const ids = deals.map((d) => d.id);
    const agora = new Date();
    const [tarefas, usuarios, conversas] = await Promise.all([
      this.prisma.dealTask.groupBy({ by: ['dealId'], where: { tenantId, dealId: { in: ids }, doneAt: null }, _count: { _all: true } }),
      this.prisma.appUser.findMany({ where: { tenantId, id: { in: [...new Set(deals.map((d) => d.assignedTo).filter(Boolean) as string[])] } }, select: { id: true, name: true } }),
      this.prisma.waConversation.findMany({ where: { tenantId, id: { in: deals.map((d) => d.conversationId).filter(Boolean) as string[] } }, select: { id: true, unread: true } }),
    ]);
    const atrasadas = await this.prisma.dealTask.groupBy({ by: ['dealId'], where: { tenantId, dealId: { in: ids }, doneAt: null, dueAt: { lt: agora } }, _count: { _all: true } });
    const nTarefas = new Map(tarefas.map((t) => [t.dealId, t._count._all]));
    const nAtrasadas = new Map(atrasadas.map((t) => [t.dealId, t._count._all]));
    const nomes = new Map(usuarios.map((u) => [u.id, u.name]));
    const naoLidas = new Map(conversas.map((c) => [c.id, c.unread]));
    return deals.map((d) => ({
      id: d.id,
      funnelId: d.funnelId,
      stageId: d.stageId,
      title: d.title,
      phone: d.phone,
      customerId: d.customerId,
      partnerId: d.partnerId,
      conversationId: d.conversationId,
      assignedTo: d.assignedTo,
      assignedName: d.assignedTo ? (nomes.get(d.assignedTo) ?? null) : null,
      value: num(d.value),
      status: d.status as DealCard['status'],
      source: d.source,
      stageEnteredAt: d.stageEnteredAt.toISOString(),
      createdAt: d.createdAt.toISOString(),
      openTasks: nTarefas.get(d.id) ?? 0,
      lateTasks: nAtrasadas.get(d.id) ?? 0,
      unread: d.conversationId ? (naoLidas.get(d.conversationId) ?? 0) : 0,
      extra: (d.extra && typeof d.extra === 'object' ? d.extra : {}) as Record<string, string>,
      tags: d.tags,
    }));
  }

  async detalhe(ctx: RequestContext, id: string): Promise<DealDetail> {
    const d = await this.prisma.deal.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!d) throw new NotFoundError('card', id);
    const [card] = await this.cartoes(ctx.tenantId, [d]);
    const [eventos, tarefas, cliente, parceiro, outros] = await Promise.all([
      this.prisma.dealEvent.findMany({ where: { dealId: id }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.dealTask.findMany({ where: { dealId: id }, orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { dueAt: 'asc' }] }),
      d.customerId ? this.prisma.customer.findFirst({ where: { id: d.customerId, tenantId: ctx.tenantId }, select: { name: true } }) : null,
      d.partnerId ? this.prisma.partner.findFirst({ where: { id: d.partnerId, tenantId: ctx.tenantId }, select: { name: true } }) : null,
      this.prisma.deal.findMany({
        where: {
          tenantId: ctx.tenantId,
          id: { not: id },
          OR: [...(d.customerId ? [{ customerId: d.customerId }] : []), ...(d.phone ? [{ phone: { in: phoneVariants(d.phone) } }] : []), ...(d.partnerId ? [{ partnerId: d.partnerId }] : [])],
        },
        include: { stage: { select: { name: true } }, funnel: { select: { name: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
    ]);
    const funilNome = (await this.prisma.funnel.findUnique({ where: { id: d.funnelId }, select: { name: true } }))?.name ?? '';
    const resumoCliente = d.customerId ? await this.resumoCliente(ctx.tenantId, d.customerId) : null;
    const userIds = [...new Set([...eventos.map((e) => e.userId), ...tarefas.map((t) => t.assignedTo)].filter(Boolean) as string[])];
    const nomes = new Map((await this.prisma.appUser.findMany({ where: { tenantId: ctx.tenantId, id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      ...card!,
      lostReason: d.lostReason,
      funnelName: funilNome,
      customer: resumoCliente,
      customerName: cliente?.name ?? null,
      partnerName: parceiro?.name ?? null,
      events: eventos.map((e) => ({ id: e.id, kind: e.kind as 'nota', text: e.text, userName: e.userId ? (nomes.get(e.userId) ?? null) : null, createdAt: e.createdAt.toISOString() })),
      tasks: tarefas.map((t) => this.tarefaRow(t, nomes)),
      others: (d.customerId || d.phone || d.partnerId ? outros : []).map((o) => ({ id: o.id, funnelName: o.funnel.name, stageName: o.stage.name, status: o.status })),
    };
  }

  /** A cliente no card: clube, cashback, objetivo e as compras (total, ticket, últimas, o que está na hora de repor). */
  private async resumoCliente(tenantId: string, customerId: string): Promise<DealCustomer | null> {
    const c = await this.prisma.customer.findFirst({ where: { id: customerId, tenantId }, include: { partner: { select: { name: true } } } });
    if (!c) return null;
    const [tot] = await this.prisma.$queryRaw<Array<{ n: number; total: Prisma.Decimal | null; last: Date | null }>>`
      SELECT count(*)::int AS n, sum(total) AS total, max(created_at) AS last FROM sale WHERE tenant_id = ${tenantId} AND customer_id = ${customerId} AND status = 'completed'`;
    const vendas = await this.prisma.sale.findMany({
      where: { tenantId, customerId, status: 'completed' },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: { id: true, number: true, createdAt: true, total: true, channel: true, items: { select: { description: true, quantity: true }, take: 6 } },
    });
    const hoje = new Date();
    const repor = (await computeRepurchase(this.prisma as never, tenantId, { customerId })).map((r) => {
      const due = new Date(Date.parse(`${r.lastPurchase}T12:00:00Z`) + r.intervalDays * DIA);
      return { productName: r.productName, dueDate: due.toISOString().slice(0, 10), late: due < hoje };
    });
    const n = tot?.n ?? 0;
    const total = num(tot?.total);
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      goal: c.goal,
      isMember: c.isMember,
      memberCode: c.memberCode,
      cashback: num(c.cashbackBalance),
      birthDate: c.birthDate?.toISOString().slice(0, 10) ?? null,
      partnerName: c.partner?.name ?? null,
      purchases: n,
      totalSpent: total,
      avgTicket: n ? Math.round((total / n) * 100) / 100 : 0,
      lastPurchase: tot?.last?.toISOString() ?? null,
      recentSales: vendas.map((v) => ({ id: v.id, number: v.number, date: v.createdAt.toISOString(), total: num(v.total), channel: v.channel, items: v.items.map((i) => `${num(i.quantity) !== 1 ? `${num(i.quantity)}× ` : ''}${i.description}`).join(', ') })),
      repurchase: repor,
    };
  }

  /** Cards da conversa do WhatsApp (o card do lead ao lado do chat): pela conversa, pela cliente ou pelo telefone. */
  async porConversa(ctx: RequestContext, conversationId: string): Promise<Array<DealCard & { funnelName: string; stageName: string }>> {
    await this.garantir(ctx.tenantId);
    const c = await this.prisma.waConversation.findFirst({ where: { id: conversationId, tenantId: ctx.tenantId }, select: { id: true, phone: true, customerId: true } });
    if (!c) throw new NotFoundError('conversa', conversationId);
    const deals = await this.prisma.deal.findMany({
      where: { tenantId: ctx.tenantId, OR: [{ conversationId: c.id }, ...(c.customerId ? [{ customerId: c.customerId }] : []), { phone: { in: phoneVariants(c.phone) } }] },
      include: { funnel: { select: { name: true, position: true } }, stage: { select: { name: true } } },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: 10,
    });
    // Card de outra origem (cliente, parceiro) com o mesmo telefone: passa a apontar para esta conversa.
    for (const d of deals) if (!d.conversationId) await this.prisma.deal.update({ where: { id: d.id }, data: { conversationId: c.id } });
    const cards = await this.cartoes(ctx.tenantId, deals);
    return cards.map((x, i) => ({ ...x, conversationId: c.id, funnelName: deals[i]!.funnel.name, stageName: deals[i]!.stage.name }));
  }

  /** Números do topo da central: fila de espera, conversas comigo e tarefas. */
  async resumo(ctx: RequestContext): Promise<CrmSummary> {
    const agora = new Date();
    const [waiting, mine, openConversations, lateTasks, openTasks] = await Promise.all([
      this.prisma.waConversation.count({ where: { tenantId: ctx.tenantId, status: 'aberta', unread: { gt: 0 }, OR: [{ needsHuman: true }, { assignedTo: null, aiEnabled: false }] } }),
      this.prisma.waConversation.count({ where: { tenantId: ctx.tenantId, status: 'aberta', assignedTo: ctx.userId } }),
      this.prisma.waConversation.count({ where: { tenantId: ctx.tenantId, status: 'aberta', unread: { gt: 0 } } }),
      this.prisma.dealTask.count({ where: { tenantId: ctx.tenantId, doneAt: null, dueAt: { lt: agora }, OR: [{ assignedTo: ctx.userId }, { assignedTo: null }] } }),
      this.prisma.dealTask.count({ where: { tenantId: ctx.tenantId, doneAt: null, OR: [{ assignedTo: ctx.userId }, { assignedTo: null }] } }),
    ]);
    return { waiting, mine, openConversations, lateTasks, openTasks };
  }

  private tarefaRow(t: Prisma.DealTaskGetPayload<object>, nomes: Map<string, string>, dealTitle?: string): DealTaskRow {
    return { id: t.id, title: t.title, dueAt: t.dueAt?.toISOString() ?? null, assignedTo: t.assignedTo, assignedName: t.assignedTo ? (nomes.get(t.assignedTo) ?? null) : null, doneAt: t.doneAt?.toISOString() ?? null, dealId: t.dealId, dealTitle };
  }

  /** Tarefas em aberto (minhas ou de todos), para a pessoa ver o que fazer hoje. */
  async tarefas(ctx: RequestContext, minhas: boolean): Promise<DealTaskRow[]> {
    const ts = await this.prisma.dealTask.findMany({
      where: { tenantId: ctx.tenantId, doneAt: null, ...(minhas ? { OR: [{ assignedTo: ctx.userId }, { assignedTo: null }] } : {}) },
      include: { deal: { select: { title: true } } },
      orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }],
      take: 300,
    });
    const nomes = new Map((await this.prisma.appUser.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return ts.map((t) => this.tarefaRow(t, nomes, t.deal.title));
  }

  // ───────────── Escrita pela equipe ─────────────

  async criar(ctx: RequestContext, d: DealCreateInput) {
    const f = await this.prisma.funnel.findFirst({ where: { id: d.funnelId, tenantId: ctx.tenantId }, include: { stages: { orderBy: { position: 'asc' } } } });
    if (!f) throw new NotFoundError('funil', d.funnelId);
    const etapa = d.stageId ? f.stages.find((s) => s.id === d.stageId) : f.stages[0];
    if (!etapa) throw new DomainError('STAGE_INVALID', 'Etapa não é deste funil.');
    let phone = so(d.phone);
    let customerId = d.customerId ?? null;
    if (customerId) {
      const c = await this.prisma.customer.findFirst({ where: { id: customerId, tenantId: ctx.tenantId }, select: { phone: true } });
      if (!c) throw new NotFoundError('cliente', customerId);
      phone ??= c.phone;
    } else if (phone) {
      customerId = (await this.prisma.customer.findFirst({ where: { tenantId: ctx.tenantId, phone: { in: phoneVariants(phone) } }, select: { id: true } }))?.id ?? null;
    }
    const conversa = d.conversationId
      ? await this.prisma.waConversation.findFirst({ where: { id: d.conversationId, tenantId: ctx.tenantId }, select: { id: true, phone: true, customerId: true } })
      : phone
        ? await this.prisma.waConversation.findFirst({ where: { tenantId: ctx.tenantId, phone: { in: phoneVariants(phone) } }, select: { id: true, phone: true, customerId: true } })
        : null;
    if (conversa) {
      phone ??= conversa.phone;
      customerId ??= conversa.customerId;
    }
    const deal = await this.novo(ctx.tenantId, {
      funnelId: f.id,
      stage: etapa,
      title: d.title,
      phone,
      customerId,
      conversationId: conversa?.id ?? null,
      value: d.value,
      assignedTo: d.assignedTo ?? ctx.userId,
      source: 'equipe',
      texto: `Card criado por ${await this.nomeUsuario(ctx)}.`,
      userId: ctx.userId,
    });
    if (d.note) await this.evento(ctx.tenantId, deal.id, 'nota', d.note, ctx.userId);
    await this.audit.record(ctx, 'deal.create', 'deal', deal.id, { funil: f.name });
    return this.detalhe(ctx, deal.id);
  }

  async atualizar(ctx: RequestContext, id: string, d: DealUpdateInput) {
    const atual = await this.prisma.deal.findFirst({ where: { id, tenantId: ctx.tenantId }, include: { stage: true } });
    if (!atual) throw new NotFoundError('card', id);
    const dados: Prisma.DealUpdateInput = {};
    if (d.title !== undefined) dados.title = d.title;
    if (d.phone !== undefined) dados.phone = so(d.phone);
    if (d.value !== undefined) dados.value = d.value;
    if (d.lostReason !== undefined) dados.lostReason = d.lostReason;
    if (d.extra !== undefined) {
      const atualExtra = (atual.extra && typeof atual.extra === 'object' ? atual.extra : {}) as Record<string, string>;
      const novo = Object.fromEntries(Object.entries({ ...atualExtra, ...d.extra }).filter(([, v]) => v !== ''));
      dados.extra = novo;
    }
    if (d.tags !== undefined) dados.tags = [...new Set(d.tags)];
    if (d.customerId !== undefined) {
      if (d.customerId && !(await this.prisma.customer.findFirst({ where: { id: d.customerId, tenantId: ctx.tenantId }, select: { id: true } }))) throw new NotFoundError('cliente', d.customerId);
      dados.customerId = d.customerId;
    }
    if (d.assignedTo !== undefined && d.assignedTo !== atual.assignedTo) {
      if (d.assignedTo && !(await this.prisma.appUser.findFirst({ where: { id: d.assignedTo, tenantId: ctx.tenantId, status: 'active' } }))) throw new NotFoundError('usuário', d.assignedTo);
      dados.assignedTo = d.assignedTo;
      const nome = d.assignedTo ? (await this.prisma.appUser.findUnique({ where: { id: d.assignedTo }, select: { name: true } }))?.name : null;
      await this.evento(ctx.tenantId, id, 'sistema', nome ? `Passado para ${nome}.` : 'Ficou sem responsável.', ctx.userId);
    }
    if (Object.keys(dados).length) await this.prisma.deal.update({ where: { id }, data: dados });
    if (d.stageId && d.stageId !== atual.stageId) {
      const etapa = await this.prisma.funnelStage.findFirst({ where: { id: d.stageId, funnelId: atual.funnelId } });
      if (!etapa) throw new DomainError('STAGE_INVALID', 'Etapa não é deste funil.');
      await this.mover(ctx.tenantId, atual, etapa, { userId: ctx.userId, quem: await this.nomeUsuario(ctx) });
    }
    return this.detalhe(ctx, id);
  }

  async nota(ctx: RequestContext, id: string, texto: string) {
    await this.meu(ctx, id);
    await this.evento(ctx.tenantId, id, 'nota', texto, ctx.userId);
    await this.prisma.deal.update({ where: { id }, data: { updatedAt: new Date() } });
    return this.detalhe(ctx, id);
  }

  async novaTarefa(ctx: RequestContext, id: string, t: DealTaskInput) {
    await this.meu(ctx, id);
    await this.prisma.dealTask.create({ data: { tenantId: ctx.tenantId, dealId: id, title: t.title, dueAt: t.dueAt ? new Date(t.dueAt) : null, assignedTo: t.assignedTo ?? ctx.userId, createdBy: ctx.userId } });
    await this.evento(ctx.tenantId, id, 'tarefa', `Tarefa criada: ${t.title}`, ctx.userId);
    return this.detalhe(ctx, id);
  }

  async concluirTarefa(ctx: RequestContext, taskId: string, feita: boolean) {
    const t = await this.prisma.dealTask.findFirst({ where: { id: taskId, tenantId: ctx.tenantId } });
    if (!t) throw new NotFoundError('tarefa', taskId);
    await this.prisma.dealTask.update({ where: { id: taskId }, data: { doneAt: feita ? new Date() : null } });
    if (feita) await this.evento(ctx.tenantId, t.dealId, 'tarefa', `Tarefa feita: ${t.title}`, ctx.userId);
    return this.detalhe(ctx, t.dealId);
  }

  async excluir(ctx: RequestContext, id: string) {
    const d = await this.meu(ctx, id);
    await this.prisma.deal.delete({ where: { id } });
    await this.audit.record(ctx, 'deal.delete', 'deal', id, { titulo: d.title });
    return { ok: true };
  }

  // ───────────── Etapas e funis ─────────────

  async salvarEtapas(ctx: RequestContext, funnelId: string, d: StageSaveInput) {
    const f = await this.prisma.funnel.findFirst({ where: { id: funnelId, tenantId: ctx.tenantId }, include: { stages: true } });
    if (!f) throw new NotFoundError('funil', funnelId);
    const manter = new Set(d.stages.map((s) => s.id).filter(Boolean));
    const sair = f.stages.filter((s) => !manter.has(s.id));
    for (const s of sair) {
      if (s.key && ETAPAS_AUTO[f.kind]?.includes(s.key)) throw new DomainError('STAGE_LOCKED', `A etapa "${s.name}" é usada pelo sistema para mover os cards sozinho: dá para renomear, mas não apagar.`);
      const n = await this.prisma.deal.count({ where: { stageId: s.id } });
      if (n) throw new DomainError('STAGE_NOT_EMPTY', `A etapa "${s.name}" tem ${n} card(s). Mova os cards antes de apagar.`);
    }
    await this.prisma.$transaction(async (tx) => {
      for (const s of sair) await tx.funnelStage.delete({ where: { id: s.id } });
      for (const [i, s] of d.stages.entries()) {
        if (s.id && f.stages.some((x) => x.id === s.id)) await tx.funnelStage.update({ where: { id: s.id }, data: { name: s.name, color: s.color, outcome: s.outcome, position: i + 1 } });
        else await tx.funnelStage.create({ data: { tenantId: ctx.tenantId, funnelId, name: s.name, color: s.color, outcome: s.outcome, position: i + 1 } });
      }
    });
    await this.audit.record(ctx, 'funnel.stages', 'funnel', funnelId, { etapas: d.stages.map((s) => s.name) });
    return this.funis(ctx);
  }

  async novoFunil(ctx: RequestContext, nome: string) {
    const pos = await this.prisma.funnel.count({ where: { tenantId: ctx.tenantId } });
    const padrao = [
      { name: 'Novo', color: '#8a9bb0', outcome: 'aberta' },
      { name: 'Em andamento', color: '#a68a64', outcome: 'aberta' },
      { name: 'Ganho', color: '#4f8a5b', outcome: 'ganho' },
      { name: 'Perdido', color: '#b0574f', outcome: 'perdido' },
    ];
    const f = await this.prisma.funnel.create({ data: { tenantId: ctx.tenantId, name: nome, kind: 'outro', position: pos + 1, stages: { create: padrao.map((s, i) => ({ ...s, tenantId: ctx.tenantId, position: i + 1 })) } } });
    await this.audit.record(ctx, 'funnel.create', 'funnel', f.id, { nome });
    return this.funis(ctx);
  }

  // ───────────── Núcleo (equipe, sistema e gatilhos usam o mesmo caminho) ─────────────

  private async meu(ctx: RequestContext, id: string) {
    const d = await this.prisma.deal.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!d) throw new NotFoundError('card', id);
    return d;
  }

  private async nomeUsuario(ctx: RequestContext) {
    return (await this.prisma.appUser.findUnique({ where: { id: ctx.userId }, select: { name: true } }))?.name ?? 'equipe';
  }

  evento(tenantId: string, dealId: string, kind: 'nota' | 'etapa' | 'sistema' | 'gatilho' | 'tarefa', text: string, userId?: string | null) {
    return this.prisma.dealEvent.create({ data: { tenantId, dealId, kind, text: text.slice(0, 4000), userId: userId ?? null } });
  }

  private statusDe(outcome: string) {
    return outcome === 'ganho' ? 'ganho' : outcome === 'perdido' ? 'perdido' : 'aberto';
  }

  async novo(
    tenantId: string,
    d: { funnelId: string; stage: { id: string; outcome: string; name: string }; title: string; phone?: string | null; customerId?: string | null; partnerId?: string | null; conversationId?: string | null; value?: number; assignedTo?: string | null; source: string; texto: string; userId?: string | null },
  ) {
    const deal = await this.prisma.deal.create({
      data: {
        tenantId,
        funnelId: d.funnelId,
        stageId: d.stage.id,
        title: d.title.slice(0, 120),
        phone: so(d.phone),
        customerId: d.customerId ?? null,
        partnerId: d.partnerId ?? null,
        conversationId: d.conversationId ?? null,
        value: d.value ?? 0,
        assignedTo: d.assignedTo ?? null,
        status: this.statusDe(d.stage.outcome),
        source: d.source,
      },
    });
    await this.evento(tenantId, deal.id, 'sistema', d.texto, d.userId);
    await this.engine.disparar(tenantId, deal, 'card_criado');
    await this.engine.disparar(tenantId, deal, 'entrou_etapa');
    return deal;
  }

  /** Muda de etapa (equipe, sistema ou gatilho): status segue a etapa, fica na linha do tempo e chama os gatilhos. */
  async mover(tenantId: string, deal: DealRow | Prisma.DealGetPayload<object>, etapa: { id: string; name: string; outcome: string }, quem: { userId?: string | null; quem: string; motivo?: string }) {
    if (deal.stageId === etapa.id) return deal;
    const de = 'stage' in deal ? deal.stage.name : ((await this.prisma.funnelStage.findUnique({ where: { id: deal.stageId }, select: { name: true } }))?.name ?? '');
    const novo = await this.prisma.deal.update({ where: { id: deal.id }, data: { stageId: etapa.id, stageEnteredAt: new Date(), status: this.statusDe(etapa.outcome) } });
    await this.evento(tenantId, deal.id, 'etapa', `${de} → ${etapa.name} (${quem.quem}${quem.motivo ? `: ${quem.motivo}` : ''}).`, quem.userId);
    await this.engine.disparar(tenantId, novo, 'entrou_etapa');
    return novo;
  }

  /**
   * Contato que chegou por fora do WhatsApp (jogo, indicação…): une ao card aberto que já existir
   * para essa cliente ou celular, em qualquer funil; sem card, cria em "Novo contato" do atendimento.
   */
  async vincularContato(tenantId: string, d: { name: string; phone: string; customerId: string; source: string; texto: string }) {
    const fim = d.phone.replace(/\D/g, '').slice(-8);
    const aberto = await this.prisma.deal.findFirst({
      where: { tenantId, status: 'aberto', OR: [{ customerId: d.customerId }, ...(fim.length === 8 ? [{ phone: { endsWith: fim } }] : [])] },
      orderBy: { createdAt: 'desc' },
    });
    if (aberto) {
      if (!aberto.customerId) await this.prisma.deal.update({ where: { id: aberto.id }, data: { customerId: d.customerId } });
      await this.evento(tenantId, aberto.id, 'sistema', d.texto, null);
      return aberto;
    }
    const a = await this.etapasAtendimento(tenantId);
    const inicio = a && (a.etapas.find((e) => e.key === 'novo') ?? a.etapas[0]);
    if (!a || !inicio) return null;
    const conv = await this.prisma.waConversation.findFirst({ where: { tenantId, phone: { endsWith: fim } }, select: { id: true } });
    return this.novo(tenantId, { funnelId: a.funil.id, stage: inicio, title: d.name, phone: d.phone, customerId: d.customerId, conversationId: conv?.id ?? null, source: d.source, texto: d.texto });
  }

  // ───────────── Para o agente de IA do WhatsApp ─────────────

  /** Etapas do funil de atendimento (a IA move o card por elas). */
  async etapasAtendimento(tenantId: string) {
    const f = await this.prisma.funnel.findFirst({ where: { tenantId, kind: 'atendimento', active: true }, orderBy: { createdAt: 'asc' } });
    if (!f) return null;
    const etapas = await this.prisma.funnelStage.findMany({ where: { funnelId: f.id }, orderBy: { position: 'asc' } });
    return { funil: f, etapas };
  }

  /** Card aberto da conversa no funil de atendimento; cria em "Novo contato" se ainda não tiver. */
  async cardDaConversa(tenantId: string, conversationId: string) {
    const a = await this.etapasAtendimento(tenantId);
    if (!a) return null;
    const aberto = await this.prisma.deal.findFirst({ where: { funnelId: a.funil.id, conversationId, status: 'aberto' }, orderBy: { createdAt: 'desc' } });
    if (aberto) return { deal: aberto, ...a };
    const c = await this.prisma.waConversation.findUnique({ where: { id: conversationId }, select: { phone: true, name: true, customerId: true, assignedTo: true } });
    const inicio = a.etapas.find((e) => e.key === 'novo') ?? a.etapas[0];
    if (!c || !inicio) return null;
    const deal = await this.novo(tenantId, { funnelId: a.funil.id, stage: inicio, title: c.name || `+${c.phone}`, phone: c.phone, customerId: c.customerId, conversationId, assignedTo: c.assignedTo, source: 'whatsapp', texto: 'Chegou pelo WhatsApp.' });
    return { deal, ...a };
  }

  async moverPelaIa(tenantId: string, dealId: string, stageId: string, motivo: string) {
    const deal = await this.prisma.deal.findFirst({ where: { id: dealId, tenantId } });
    const etapa = deal && (await this.prisma.funnelStage.findFirst({ where: { id: stageId, funnelId: deal.funnelId } }));
    if (!deal || !etapa) throw new Error('etapa não encontrada');
    return this.mover(tenantId, deal, etapa, { quem: 'IA', motivo });
  }

  /** Tarefa para a equipe no card, com o resumo na linha do tempo. */
  async tarefaPelaIa(tenantId: string, dealId: string, titulo: string, resumo: string) {
    const deal = await this.prisma.deal.findFirst({ where: { id: dealId, tenantId }, select: { id: true, assignedTo: true } });
    if (!deal) throw new Error('card não encontrado');
    await this.evento(tenantId, deal.id, 'nota', `Resumo da IA: ${resumo}`.slice(0, 2000));
    const t = await this.prisma.dealTask.create({ data: { tenantId, dealId: deal.id, title: titulo.slice(0, 200), dueAt: new Date(Date.now() + 2 * 3600_000), assignedTo: deal.assignedTo } });
    await this.evento(tenantId, deal.id, 'tarefa', `Tarefa criada pela IA: ${t.title}`);
    await this.prisma.deal.update({ where: { id: deal.id }, data: { updatedAt: new Date() } });
    return t;
  }

  // ───────────── Funis que andam sozinhos ─────────────

  /** A cada 30 s: conversa nova vira card; resposta, carrinho e compra movem o card de atendimento. */
  @Cron('*/30 * * * * *')
  async cicloAtendimento() {
    if (this.rodando || process.env.FUNIL_AUTOMATICO === '0') return;
    this.rodando = true;
    try {
      await this.exclusivo(() => this.sincronizarAtendimento());
    } catch (e) {
      this.log.error(`Atendimento: ${(e as Error).message}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma vez por dia (e pelo botão "atualizar agora"): clientes e parceiros. */
  @Cron('0 10 6 * * *', { timeZone: 'America/Sao_Paulo' })
  async cicloDiario() {
    if (process.env.FUNIL_AUTOMATICO === '0') return;
    const ts = await this.prisma.funnel.findMany({ where: { kind: { in: ['clientes', 'parceiros'] }, active: true }, select: { tenantId: true }, distinct: ['tenantId'] });
    for (const t of ts) {
      await this.exclusivo(() => this.sincronizarClientes(t.tenantId)).catch((e) => this.log.error(`Clientes: ${(e as Error).message}`));
      await this.exclusivo(() => this.sincronizarParceiros(t.tenantId)).catch((e) => this.log.error(`Parceiros: ${(e as Error).message}`));
    }
  }

  private async etapasPorChave(funnelId: string) {
    const ss = await this.prisma.funnelStage.findMany({ where: { funnelId } });
    return { todas: ss, porChave: new Map(ss.filter((s) => s.key).map((s) => [s.key!, s])) };
  }

  async sincronizarAtendimento(tenantId?: string) {
    const funis = await this.prisma.funnel.findMany({ where: { kind: 'atendimento', active: true, ...(tenantId ? { tenantId } : {}) } });
    let criados = 0;
    let movidos = 0;
    for (const f of funis) {
      const { todas, porChave } = await this.etapasPorChave(f.id);
      const auto = new Set(todas.filter((s) => s.key && ETAPAS_AUTO.atendimento!.includes(s.key)).map((s) => s.id));
      const novo = porChave.get('novo');
      // 1. Conversa que chegou depois de o funil existir e não tem card aberto (nem fechado há menos de 7 dias).
      if (novo) {
        const conversas = await this.prisma.$queryRaw<Array<{ id: string; phone: string; name: string | null; customer_id: string | null; assigned_to: string | null }>>`
          SELECT c.id, c.phone, c.name, c.customer_id, c.assigned_to FROM wa_conversation c
           WHERE c.tenant_id = ${f.tenantId} AND c.last_inbound_at > ${f.createdAt} AND c.last_inbound_at > now() - interval '2 days'
             AND NOT EXISTS (SELECT 1 FROM deal d WHERE d.funnel_id = ${f.id} AND d.conversation_id = c.id AND (d.status = 'aberto' OR d.updated_at > now() - interval '7 days'))
           LIMIT 200`;
        for (const c of conversas) {
          await this.novo(f.tenantId, { funnelId: f.id, stage: novo, title: c.name || `+${c.phone}`, phone: c.phone, customerId: c.customer_id, conversationId: c.id, assignedTo: c.assigned_to, source: 'whatsapp', texto: 'Chegou pelo WhatsApp.' });
          criados++;
        }
      }
      const abertos = await this.prisma.deal.findMany({ where: { funnelId: f.id, status: 'aberto', stageId: { in: [...auto] }, conversationId: { not: null } }, include: { stage: true } });
      for (const d of abertos) {
        // A conversa ligou a cliente depois: o card também liga.
        let customerId = d.customerId;
        if (!customerId) {
          customerId = (await this.prisma.waConversation.findUnique({ where: { id: d.conversationId! }, select: { customerId: true } }))?.customerId ?? null;
          if (customerId) await this.prisma.deal.update({ where: { id: d.id }, data: { customerId } });
        }
        // Comprou depois que o card abriu: vai para "Comprou" com o valor da venda.
        if (customerId && porChave.get('comprou')) {
          const venda = await this.prisma.sale.findFirst({ where: { tenantId: f.tenantId, customerId, status: 'completed', createdAt: { gt: d.createdAt } }, orderBy: { createdAt: 'asc' }, select: { number: true, total: true } });
          if (venda) {
            await this.prisma.deal.update({ where: { id: d.id }, data: { value: venda.total } });
            await this.mover(f.tenantId, d, porChave.get('comprou')!, { quem: 'sozinho', motivo: `venda nº ${venda.number}, R$ ${num(venda.total).toFixed(2).replace('.', ',')}` });
            movidos++;
            continue;
          }
        }
        const chave = d.stage.key;
        const carrinho = porChave.get('pedido') && (chave === 'novo' || chave === 'atendimento') ? await this.prisma.waCart.findFirst({ where: { tenantId: f.tenantId, conversationId: d.conversationId, createdAt: { gt: d.createdAt } }, select: { id: true } }) : null;
        if (carrinho) {
          await this.mover(f.tenantId, d, porChave.get('pedido')!, { quem: 'sozinho', motivo: 'carrinho enviado na conversa' });
          movidos++;
          continue;
        }
        if (chave === 'novo' && porChave.get('atendimento')) {
          const resposta = await this.prisma.waMessage.findFirst({ where: { conversationId: d.conversationId!, direction: 'out', author: { in: ['equipe', 'ia'] }, createdAt: { gt: d.createdAt } }, select: { author: true } });
          if (resposta) {
            await this.mover(f.tenantId, d, porChave.get('atendimento')!, { quem: 'sozinho', motivo: resposta.author === 'ia' ? 'a IA respondeu' : 'a equipe respondeu' });
            movidos++;
          }
        }
      }
    }
    return { criados, movidos };
  }

  /** Cada cliente que já comprou num card, na etapa que as compras dela indicam. */
  async sincronizarClientes(tenantId: string) {
    const f = await this.prisma.funnel.findFirst({ where: { tenantId, kind: 'clientes', active: true } });
    if (!f) return { criados: 0, movidos: 0 };
    const { todas, porChave } = await this.etapasPorChave(f.id);
    const auto = new Set(todas.filter((s) => s.key && ETAPAS_AUTO.clientes!.includes(s.key)).map((s) => s.id));
    const compras = await this.prisma.$queryRaw<Array<{ customer_id: string; n: number; last: Date; total: Prisma.Decimal; name: string; phone: string | null }>>`
      SELECT s.customer_id, count(*)::int AS n, max(s.created_at) AS last, sum(s.total) AS total, c.name, c.phone
        FROM sale s JOIN customer c ON c.id = s.customer_id
       WHERE s.tenant_id = ${tenantId} AND s.status = 'completed' AND c.active
       GROUP BY s.customer_id, c.name, c.phone`;
    const recompra = new Set((await computeRepurchase(this.prisma as never, tenantId)).map((r) => r.customerId));
    const existentes = await this.prisma.deal.findMany({ where: { funnelId: f.id, customerId: { not: null } }, include: { stage: true }, orderBy: { createdAt: 'desc' } });
    const porCliente = new Map<string, (typeof existentes)[number]>();
    for (const d of existentes) if (!porCliente.has(d.customerId!)) porCliente.set(d.customerId!, d);
    let criados = 0;
    let movidos = 0;
    const agora = Date.now();
    for (const c of compras) {
      const dias = Math.floor((agora - new Date(c.last).getTime()) / DIA);
      const chave = dias > 120 ? 'inativa' : dias > 60 ? 'sumida' : recompra.has(c.customer_id) ? 'recompra' : c.n === 1 && dias <= 30 ? 'primeira' : 'ativa';
      const alvo = porChave.get(chave);
      if (!alvo) continue;
      const card = porCliente.get(c.customer_id);
      if (!card) {
        await this.novo(tenantId, { funnelId: f.id, stage: alvo, title: c.name, phone: c.phone, customerId: c.customer_id, value: num(c.total), source: 'compras', texto: `${c.n} compra(s), a última há ${dias} dia(s).` });
        criados++;
        continue;
      }
      if (num(card.value) !== num(c.total)) await this.prisma.deal.update({ where: { id: card.id }, data: { value: num(c.total) } });
      if (card.stageId === alvo.id || !auto.has(card.stageId)) continue;
      await this.mover(tenantId, card, alvo, { quem: 'sozinho', motivo: `${c.n} compra(s), a última há ${dias} dia(s)` });
      movidos++;
    }
    return { criados, movidos };
  }

  /** Parceiro cadastrado vira "Parceiro ativo"; sem indicar venda há 60 dias, "Parado". */
  async sincronizarParceiros(tenantId: string) {
    const f = await this.prisma.funnel.findFirst({ where: { tenantId, kind: 'parceiros', active: true } });
    if (!f) return { criados: 0, movidos: 0 };
    const { todas, porChave } = await this.etapasPorChave(f.id);
    const podeMover = new Set(todas.filter((s) => s.key && ['prospeccao', 'contato', 'proposta', ...ETAPAS_AUTO.parceiros!].includes(s.key)).map((s) => s.id));
    const ps = await this.prisma.$queryRaw<Array<{ id: string; name: string; phone: string | null; active: boolean; created_at: Date; last_sale: Date | null; n: number }>>`
      SELECT p.id, p.name, p.phone, p.active, p.created_at, max(s.created_at) AS last_sale, count(s.id)::int AS n
        FROM partner p LEFT JOIN sale s ON s.partner_id = p.id AND s.status = 'completed'
       WHERE p.tenant_id = ${tenantId} GROUP BY p.id`;
    let criados = 0;
    let movidos = 0;
    for (const p of ps) {
      const recente = (p.last_sale && Date.now() - new Date(p.last_sale).getTime() < 60 * DIA) || Date.now() - new Date(p.created_at).getTime() < 30 * DIA;
      const alvo = porChave.get(p.active && recente ? 'ativo' : 'parado');
      if (!alvo) continue;
      const tel = so(p.phone);
      let card = await this.prisma.deal.findFirst({ where: { funnelId: f.id, partnerId: p.id }, include: { stage: true }, orderBy: { createdAt: 'desc' } });
      if (!card && tel) {
        // Card de prospecção do mesmo telefone: liga ao parceiro cadastrado.
        card = await this.prisma.deal.findFirst({ where: { funnelId: f.id, partnerId: null, phone: { in: phoneVariants(tel) } }, include: { stage: true }, orderBy: { createdAt: 'desc' } });
        if (card) await this.prisma.deal.update({ where: { id: card.id }, data: { partnerId: p.id } });
      }
      const motivo = p.n ? `${p.n} venda(s) indicada(s)${p.last_sale ? `, a última em ${new Date(p.last_sale).toLocaleDateString('pt-BR')}` : ''}` : 'cadastrado como parceiro';
      if (!card) {
        await this.novo(tenantId, { funnelId: f.id, stage: alvo, title: p.name, phone: tel, partnerId: p.id, source: 'parceiros', texto: `Parceiro cadastrado: ${motivo}.` });
        criados++;
        continue;
      }
      if (card.stageId === alvo.id || !podeMover.has(card.stageId)) continue;
      await this.mover(tenantId, card, alvo, { quem: 'sozinho', motivo });
      movidos++;
    }
    return { criados, movidos };
  }

  async sincronizarAgora(ctx: RequestContext) {
    await this.garantir(ctx.tenantId);
    const r = await this.exclusivo(async () => ({ atendimento: await this.sincronizarAtendimento(ctx.tenantId), clientes: await this.sincronizarClientes(ctx.tenantId), parceiros: await this.sincronizarParceiros(ctx.tenantId) }));
    await this.engine.processar();
    return r;
  }
}
