import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TriggerRow, TriggerSaveInput } from '@mercearia/contracts';
import { AuditService } from '../../common/audit.service';
import { DomainError, NotFoundError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';

/** Cadastro dos gatilhos do funil. Quem executa é o TriggerEngine. */
@Injectable()
export class TriggersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async listar(ctx: RequestContext, funnelId: string): Promise<TriggerRow[]> {
    const gs = await this.prisma.funnelTrigger.findMany({ where: { tenantId: ctx.tenantId, funnelId }, orderBy: { createdAt: 'asc' } });
    const runs = await this.prisma.triggerRun.groupBy({ by: ['triggerId', 'status'], where: { tenantId: ctx.tenantId, triggerId: { in: gs.map((g) => g.id) } }, _count: { _all: true } });
    const conta = (id: string, st: string) => runs.find((r) => r.triggerId === id && r.status === st)?._count._all ?? 0;
    return gs.map((g) => ({
      id: g.id,
      funnelId: g.funnelId,
      stageId: g.stageId,
      name: g.name,
      event: g.event as TriggerRow['event'],
      hours: g.hours,
      actions: g.actions as TriggerRow['actions'],
      active: g.active,
      runs: { pendentes: conta(g.id, 'pendente'), feitos: conta(g.id, 'feito'), erros: conta(g.id, 'erro') },
    }));
  }

  private async validar(ctx: RequestContext, d: TriggerSaveInput) {
    const f = await this.prisma.funnel.findFirst({ where: { id: d.funnelId, tenantId: ctx.tenantId }, include: { stages: { select: { id: true } } } });
    if (!f) throw new NotFoundError('funil', d.funnelId);
    const etapas = new Set(f.stages.map((s) => s.id));
    if (d.stageId && !etapas.has(d.stageId)) throw new DomainError('STAGE_INVALID', 'A etapa não é deste funil.');
    for (const a of d.actions) {
      if (a.type === 'mover_etapa' && !etapas.has(a.stageId)) throw new DomainError('STAGE_INVALID', 'A etapa de destino não é deste funil.');
      if (a.type === 'atribuir' && !(await this.prisma.appUser.findFirst({ where: { id: a.userId, tenantId: ctx.tenantId, status: 'active' } }))) throw new NotFoundError('usuário', a.userId);
    }
  }

  private dados(d: TriggerSaveInput) {
    return { funnelId: d.funnelId, stageId: d.event === 'card_criado' ? null : (d.stageId ?? null), name: d.name, event: d.event, hours: d.event === 'sem_resposta' ? (d.hours ?? 24) : null, actions: d.actions as Prisma.InputJsonValue, active: d.active };
  }

  async criar(ctx: RequestContext, d: TriggerSaveInput) {
    await this.validar(ctx, d);
    const g = await this.prisma.funnelTrigger.create({ data: { tenantId: ctx.tenantId, ...this.dados(d) } });
    await this.audit.record(ctx, 'trigger.create', 'funnel_trigger', g.id, { nome: d.name, ativo: d.active });
    return this.listar(ctx, d.funnelId);
  }

  async salvar(ctx: RequestContext, id: string, d: TriggerSaveInput) {
    const g = await this.prisma.funnelTrigger.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!g) throw new NotFoundError('gatilho', id);
    await this.validar(ctx, d);
    await this.prisma.funnelTrigger.update({ where: { id }, data: this.dados(d) });
    // Desligou: o que estava na fila não segue.
    if (!d.active) await this.prisma.triggerRun.updateMany({ where: { triggerId: id, status: 'pendente' }, data: { status: 'cancelado', error: 'gatilho desligado' } });
    await this.audit.record(ctx, 'trigger.update', 'funnel_trigger', id, { nome: d.name, ativo: d.active });
    return this.listar(ctx, d.funnelId);
  }

  async excluir(ctx: RequestContext, id: string) {
    const g = await this.prisma.funnelTrigger.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!g) throw new NotFoundError('gatilho', id);
    await this.prisma.funnelTrigger.delete({ where: { id } });
    await this.audit.record(ctx, 'trigger.delete', 'funnel_trigger', id, { nome: g.name });
    return this.listar(ctx, g.funnelId);
  }
}
