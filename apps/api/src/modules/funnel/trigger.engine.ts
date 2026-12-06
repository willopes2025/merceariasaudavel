import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { preencherMensagem, triggerActionSchema, type FunnelKind, type TriggerAction, type TriggerEvent } from '@mercearia/contracts';
import { PrismaService } from '../../common/prisma/prisma.service';
import { WhatsappSender } from '../notify/whatsapp.sender';

/** O que o motor precisa do serviço do funil (ligado depois, para não haver dependência circular). */
export interface FunilParaGatilhos {
  mover(tenantId: string, deal: Prisma.DealGetPayload<object>, etapa: { id: string; name: string; outcome: string }, quem: { quem: string; motivo?: string }): Promise<unknown>;
  evento(tenantId: string, dealId: string, kind: 'gatilho' | 'tarefa' | 'nota' | 'sistema', text: string): Promise<unknown>;
}

const MAX_POR_VOLTA = 50;

/**
 * Gatilhos do funil (no modelo da Aritana): quando acontece X, faz as ações em ordem, com esperas.
 * Cada card que dispara um gatilho vira uma linha na fila (trigger_run), que anda passo a passo.
 * Gatilho de etapa para sozinho se o card sair da etapa antes de terminar.
 */
@Injectable()
export class TriggerEngine {
  private readonly log = new Logger('Gatilhos');
  private funil: FunilParaGatilhos | null = null;
  private rodando: Promise<void> | null = null;
  private ultimoSemResposta = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: WhatsappSender,
  ) {}

  ligar(funil: FunilParaGatilhos) {
    this.funil = funil;
  }

  /** Card criado ou mudou de etapa: põe na fila os gatilhos ligados que valem para ele. */
  async disparar(tenantId: string, deal: Prisma.DealGetPayload<object>, evento: Exclude<TriggerEvent, 'sem_resposta'>) {
    const gs = await this.prisma.funnelTrigger.findMany({ where: { tenantId, funnelId: deal.funnelId, event: evento, active: true, ...(evento === 'entrou_etapa' ? { stageId: deal.stageId } : {}) } });
    for (const g of gs) {
      // Proteção contra laço (gatilho que move para a etapa que dispara ele mesmo).
      const recente = await this.prisma.triggerRun.findFirst({ where: { triggerId: g.id, dealId: deal.id, createdAt: { gt: new Date(Date.now() - 60_000) } }, select: { id: true } });
      if (recente) continue;
      await this.prisma.triggerRun.create({ data: { tenantId, triggerId: g.id, dealId: deal.id, stageId: deal.stageId } });
    }
    if (gs.length) setImmediate(() => void this.processar());
  }

  @Cron('*/20 * * * * *')
  async tick() {
    if (process.env.FUNIL_AUTOMATICO === '0') return;
    if (Date.now() - this.ultimoSemResposta > 5 * 60_000) {
      this.ultimoSemResposta = Date.now();
      await this.verificarSemResposta().catch((e) => this.log.error(`Sem resposta: ${(e as Error).message}`));
    }
    await this.processar();
  }

  /** Uma volta na fila (também chamada depois de disparar e pelos testes). Se já está rodando, espera. */
  processar(): Promise<void> {
    if (this.rodando) return this.rodando;
    this.rodando = this.volta().finally(() => (this.rodando = null));
    return this.rodando;
  }

  private async volta() {
    const runs = await this.prisma.triggerRun.findMany({ where: { status: 'pendente', runAt: { lte: new Date() } }, orderBy: { runAt: 'asc' }, take: MAX_POR_VOLTA, include: { trigger: true, deal: true } });
    for (const r of runs) {
      try {
        await this.executar(r);
      } catch (e) {
        const msg = (e as Error).message.slice(0, 300);
        await this.prisma.triggerRun.update({ where: { id: r.id }, data: { status: 'erro', error: msg } });
        await this.funil?.evento(r.tenantId, r.dealId, 'gatilho', `Gatilho "${r.trigger.name}" parou: ${msg}`);
      }
    }
  }

  private async executar(r: Prisma.TriggerRunGetPayload<{ include: { trigger: true; deal: true } }>) {
    const g = r.trigger;
    const fim = (status: 'feito' | 'cancelado', error?: string) => this.prisma.triggerRun.update({ where: { id: r.id }, data: { status, error: error ?? null } });
    if (!g.active) return fim('cancelado', 'gatilho desligado');
    const acoes = (Array.isArray(g.actions) ? g.actions : []).map((a) => triggerActionSchema.safeParse(a)).filter((p) => p.success).map((p) => p.data as TriggerAction);
    for (let i = r.step; i < acoes.length; i++) {
      const deal = await this.prisma.deal.findUnique({ where: { id: r.dealId } });
      if (!deal) return fim('cancelado', 'card apagado');
      if (g.event === 'entrou_etapa' && r.stageId && deal.stageId !== r.stageId) return fim('cancelado', 'o card saiu da etapa');
      if (g.event === 'sem_resposta' && (await this.clienteRespondeu(deal.conversationId, r.createdAt))) return fim('cancelado', 'a cliente respondeu');
      const a = acoes[i]!;
      if (a.type === 'esperar') {
        await this.prisma.triggerRun.update({ where: { id: r.id }, data: { step: i + 1, runAt: new Date(Date.now() + a.minutes * 60_000) } });
        return;
      }
      await this.acao(r.tenantId, deal, a, g.name);
      await this.prisma.triggerRun.update({ where: { id: r.id }, data: { step: i + 1 } });
    }
    return fim('feito');
  }

  private async acao(tenantId: string, deal: Prisma.DealGetPayload<object>, a: TriggerAction, nome: string) {
    const f = this.funil!;
    if (a.type === 'enviar_whatsapp') {
      const cliente = deal.customerId ? await this.prisma.customer.findUnique({ where: { id: deal.customerId }, select: { name: true, phone: true, allowWhatsapp: true } }) : null;
      const fone = deal.phone ?? cliente?.phone ?? null;
      if (!fone) return f.evento(tenantId, deal.id, 'gatilho', `"${nome}": sem telefone, mensagem não enviada.`);
      if (cliente && !cliente.allowWhatsapp) return f.evento(tenantId, deal.id, 'gatilho', `"${nome}": a cliente pediu para não receber mensagens.`);
      const texto = preencherMensagem(a.text, { nome: cliente?.name ?? deal.title });
      const r = await this.sender.sendText(fone, texto, { tenantId, author: 'sistema' });
      if (!r.ok) throw new Error(`WhatsApp não enviou: ${r.reason}`);
      return f.evento(tenantId, deal.id, 'gatilho', `"${nome}": mensagem enviada no WhatsApp.`);
    }
    if (a.type === 'mover_etapa') {
      const etapa = await this.prisma.funnelStage.findFirst({ where: { id: a.stageId, funnelId: deal.funnelId } });
      if (!etapa) throw new Error('a etapa de destino não existe mais');
      return f.mover(tenantId, deal, etapa, { quem: `gatilho "${nome}"` });
    }
    if (a.type === 'criar_tarefa') {
      const titulo = preencherMensagem(a.title, { nome: deal.title });
      await this.prisma.dealTask.create({ data: { tenantId, dealId: deal.id, title: titulo, dueAt: new Date(Date.now() + a.dueHours * 3_600_000), assignedTo: deal.assignedTo } });
      return f.evento(tenantId, deal.id, 'tarefa', `Tarefa criada pelo gatilho "${nome}": ${titulo}`);
    }
    if (a.type === 'atribuir') {
      const u = await this.prisma.appUser.findFirst({ where: { id: a.userId, tenantId, status: 'active' }, select: { name: true } });
      if (!u) throw new Error('a pessoa não está mais ativa');
      await this.prisma.deal.update({ where: { id: deal.id }, data: { assignedTo: a.userId } });
      return f.evento(tenantId, deal.id, 'gatilho', `"${nome}": passado para ${u.name}.`);
    }
    if (a.type === 'nota') return f.evento(tenantId, deal.id, 'gatilho', preencherMensagem(a.text, { nome: deal.title }));
  }

  private async clienteRespondeu(conversationId: string | null, desde: Date) {
    if (!conversationId) return false;
    return !!(await this.prisma.waMessage.findFirst({ where: { conversationId, direction: 'in', createdAt: { gt: desde } }, select: { id: true } }));
  }

  /** Cards abertos cuja última mensagem foi da loja há mais de X horas: entra na fila do gatilho "sem resposta". */
  async verificarSemResposta() {
    const gs = await this.prisma.funnelTrigger.findMany({ where: { event: 'sem_resposta', active: true } });
    for (const g of gs) {
      const horas = Math.max(1, g.hours ?? 24);
      const ids = await this.prisma.$queryRaw<Array<{ id: string; stage_id: string }>>`
        SELECT d.id, d.stage_id FROM deal d
          JOIN LATERAL (SELECT m.direction, m.created_at FROM wa_message m WHERE m.conversation_id = d.conversation_id ORDER BY m.created_at DESC LIMIT 1) ult ON true
         WHERE d.funnel_id = ${g.funnelId} AND d.status = 'aberto' ${g.stageId ? Prisma.sql`AND d.stage_id = ${g.stageId}` : Prisma.empty}
           AND ult.direction = 'out' AND ult.created_at < now() - make_interval(hours => ${horas})
           AND NOT EXISTS (SELECT 1 FROM trigger_run r WHERE r.trigger_id = ${g.id} AND r.deal_id = d.id AND r.created_at > ult.created_at)
         LIMIT 200`;
      for (const x of ids) await this.prisma.triggerRun.create({ data: { tenantId: g.tenantId, triggerId: g.id, dealId: x.id, stageId: x.stage_id } });
    }
  }

  /** Gatilhos que vêm prontos (desligados): a loja revê a mensagem e liga quando quiser. */
  async instalarPadrao(tenantId: string, kind: Exclude<FunnelKind, 'outro'>, funnelId: string, etapas: Array<{ id: string; key: string | null }>) {
    const e = (k: string) => etapas.find((s) => s.key === k)?.id ?? null;
    const prontos: Array<{ name: string; event: TriggerEvent; stageId?: string | null; hours?: number; actions: TriggerAction[] }> = [];
    if (kind === 'atendimento') {
      prontos.push(
        { name: 'Retomar quem parou de responder', event: 'sem_resposta', stageId: e('atendimento'), hours: 24, actions: [{ type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Conseguiu ver o que conversamos? Se ficou alguma dúvida, é só me chamar por aqui 😊' }] },
        { name: 'Carrinho enviado e não fechado', event: 'entrou_etapa', stageId: e('pedido'), actions: [{ type: 'esperar', minutes: 180 }, { type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Seu carrinho continua separado aqui. Quer que eu finalize o pedido para você?' }] },
        { name: 'Pós-venda: como foi a compra', event: 'entrou_etapa', stageId: e('comprou'), actions: [{ type: 'esperar', minutes: 3 * 24 * 60 }, { type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Tudo certo com a sua compra na Mercearia Saudável? Conta pra gente o que achou 💚' }] },
      );
    }
    if (kind === 'clientes') {
      prontos.push(
        { name: 'Lembrete de recompra', event: 'entrou_etapa', stageId: e('recompra'), actions: [{ type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Pelo seu ritmo, está chegando a hora de repor os seus produtos. Quer que eu separe para você?' }] },
        { name: 'Cliente sumida: mensagem e ligação', event: 'entrou_etapa', stageId: e('sumida'), actions: [{ type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Sentimos sua falta aqui na Mercearia Saudável 💚 Chegaram novidades que têm a sua cara. Passa aqui ou me chama!' }, { type: 'criar_tarefa', title: 'Ligar para {nome} (cliente sumida)', dueHours: 48 }] },
        { name: 'Boas-vindas depois da primeira compra', event: 'entrou_etapa', stageId: e('primeira'), actions: [{ type: 'esperar', minutes: 2 * 24 * 60 }, { type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! Obrigada pela primeira compra na Mercearia Saudável. Qualquer dúvida sobre os produtos, é só chamar aqui 😊' }] },
      );
    }
    if (kind === 'parceiros') {
      prontos.push(
        { name: 'Retornar a proposta', event: 'entrou_etapa', stageId: e('proposta'), actions: [{ type: 'criar_tarefa', title: 'Retornar a proposta para {nome}', dueHours: 48 }] },
        { name: 'Parceiro parado: reativar', event: 'entrou_etapa', stageId: e('parado'), actions: [{ type: 'criar_tarefa', title: 'Falar com {nome}: está sem indicar vendas', dueHours: 72 }] },
      );
    }
    for (const p of prontos) {
      if (p.event === 'entrou_etapa' && !p.stageId) continue;
      await this.prisma.funnelTrigger.create({ data: { tenantId, funnelId, stageId: p.stageId ?? null, name: p.name, event: p.event, hours: p.hours ?? null, actions: p.actions as Prisma.InputJsonValue, active: false } });
    }
  }
}
