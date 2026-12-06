import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { SupportMessageRow, SupportStatus, SupportTicketDetail, SupportTicketInput, SupportTicketRow } from '@mercearia/contracts';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';

const STATUS = new Set(['aberto', 'andamento', 'aguardando_cliente', 'resolvido', 'fechado']);

/** Mensagem que o Hub manda de volta (só as públicas do chamado). */
export interface MensagemHub {
  autor: 'cliente' | 'wide';
  nome: string | null;
  texto: string;
  em: string;
}

/**
 * Suporte: a equipe abre chamados aqui; o Hub da Wide busca os novos pela ponte (HUB_CHAVE), cria o chamado lá
 * e devolve número, situação e respostas. Assim a loja acompanha tudo sem sair do sistema.
 */
@Injectable()
export class SupportService {
  private readonly log = new Logger('Suporte');

  constructor(private readonly prisma: PrismaService) {}

  private linha(t: { id: string; number: number; hubNumber: number | null; subject: string; category: string; urgent: boolean; status: string; createdByName: string | null; createdAt: Date; updatedAt: Date }): SupportTicketRow {
    return {
      id: t.id,
      number: t.number,
      hubNumber: t.hubNumber,
      subject: t.subject,
      category: t.category as SupportTicketRow['category'],
      urgent: t.urgent,
      status: t.status as SupportStatus,
      createdByName: t.createdByName,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      lastFromWide: t.status === 'aguardando_cliente',
    };
  }

  async listar(ctx: RequestContext): Promise<SupportTicketRow[]> {
    const ts = await this.prisma.supportTicket.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { updatedAt: 'desc' }, take: 200 });
    return ts.map((t) => this.linha(t));
  }

  async abrir(ctx: RequestContext, id: string): Promise<SupportTicketDetail> {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, tenantId: ctx.tenantId }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    return {
      ...this.linha(t),
      description: t.description,
      hubSyncedAt: t.hubSyncedAt?.toISOString() ?? null,
      messages: t.messages.map((m): SupportMessageRow => ({ id: m.id, author: m.author as 'loja' | 'wide', name: m.name, text: m.text, pending: m.author === 'loja' && !m.sentToHub, createdAt: m.createdAt.toISOString() })),
    };
  }

  private async nomeUsuario(ctx: RequestContext) {
    const u = await this.prisma.appUser.findUnique({ where: { id: ctx.userId }, select: { name: true } });
    return u?.name ?? null;
  }

  async criar(ctx: RequestContext, d: SupportTicketInput) {
    const nome = await this.nomeUsuario(ctx);
    const t = await this.prisma.supportTicket.create({ data: { tenantId: ctx.tenantId, subject: d.subject, description: d.description, category: d.category, urgent: d.urgent, createdBy: ctx.userId, createdByName: nome } });
    this.avisarHub();
    return this.abrir(ctx, t.id);
  }

  async responder(ctx: RequestContext, id: string, texto: string) {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    await this.prisma.supportMessage.create({ data: { tenantId: ctx.tenantId, ticketId: id, author: 'loja', name: await this.nomeUsuario(ctx), text: texto } });
    await this.prisma.supportTicket.update({ where: { id }, data: { status: ['resolvido', 'aguardando_cliente'].includes(t.status) ? 'andamento' : t.status, updatedAt: new Date() } });
    this.avisarHub();
    return this.abrir(ctx, id);
  }

  /** Pede ao Hub para buscar já (sem esperar a rodada de 15 min). Não leva segredo: o Hub só lê pela ponte cadastrada. */
  private avisarHub() {
    const hub = (process.env.HUB_URL || 'https://hub.wideic.com').replace(/\/$/, '');
    const base = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
    if (!base || process.env.NODE_ENV === 'test' || process.env.HUB_AVISO === '0') return;
    void fetch(`${hub}/v1/ponte/avisar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: `${base}/v1/hub/implantacao` }), signal: AbortSignal.timeout(8000) }).catch((e) => this.log.debug(`Hub não avisado: ${(e as Error).message}`));
  }

  // ───────────── Ponte com o Hub ─────────────

  /** O que o Hub precisa levar: chamados sem número e mensagens da loja ainda não enviadas. */
  async pendentesParaHub(tenantId: string) {
    const ts = await this.prisma.supportTicket.findMany({
      where: { tenantId, OR: [{ hubToken: null }, { messages: { some: { author: 'loja', sentToHub: false } } }, { status: { notIn: ['fechado'] } }] },
      include: { messages: { where: { author: 'loja', sentToHub: false }, orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    return ts.map((t) => ({
      id: t.id,
      numeroLoja: t.number,
      token: t.hubToken,
      assunto: t.subject,
      descricao: t.description,
      categoria: t.category,
      urgente: t.urgent,
      solicitante: t.createdByName,
      criadoEm: t.createdAt.toISOString(),
      mensagensNovas: t.messages.map((m) => ({ id: m.id, nome: m.name, texto: m.text, em: m.createdAt.toISOString() })),
    }));
  }

  /** O Hub devolve número, link, situação e as mensagens públicas do chamado. */
  async sincronizarDoHub(tenantId: string, id: string, d: { numero: number; token: string; status: string; mensagens: MensagemHub[]; enviadas: string[] }) {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, tenantId } });
    if (!t) throw new NotFoundException('Chamado não encontrado.');
    await this.prisma.$transaction(async (tx) => {
      if (d.enviadas.length) await tx.supportMessage.updateMany({ where: { ticketId: id, id: { in: d.enviadas } }, data: { sentToHub: true } });
      const antes = await tx.supportMessage.count({ where: { ticketId: id, author: 'wide' } });
      // As respostas da Wide vêm do Hub (a lista de lá é a verdade); as da loja já estão aqui.
      await tx.supportMessage.deleteMany({ where: { ticketId: id, author: 'wide' } });
      const daWide = d.mensagens.filter((m) => m.autor === 'wide');
      if (daWide.length) await tx.supportMessage.createMany({ data: daWide.map((m) => ({ tenantId, ticketId: id, author: 'wide', name: m.nome ?? 'Wide', text: m.texto, sentToHub: true, createdAt: new Date(m.em) })) });
      const status = STATUS.has(d.status) ? d.status : t.status;
      const mudou = status !== t.status || daWide.length !== antes;
      await tx.supportTicket.update({ where: { id }, data: { hubNumber: d.numero, hubToken: d.token, status, hubSyncedAt: new Date(), ...(mudou ? { updatedAt: new Date() } : {}) } });
    });
    return { ok: true };
  }
}
