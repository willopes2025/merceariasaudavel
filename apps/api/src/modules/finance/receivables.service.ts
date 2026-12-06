import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  SALE_CHANNELS,
  addDays,
  monthlyDueDates,
  splitAmount,
  type EntryEditInput,
  type ForecastConfirmInput,
  type InstallmentScope,
  financeConfigSchema,
  todayBR,
  type FinanceConfig,
  type PaymentFeesInput,
  type PaymentMethodFees,
  type Receivable,
  type ReceivableManualInput,
  type ReceivableQuery,
  type ReceivableSettleInput,
  type InstallmentFee,
  type ReceivablesSummary,
} from '@mercearia/contracts';
import { AuditService } from '../../common/audit.service';
import { ConflictError, NotFoundError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';
import { LedgerService } from './ledger.service';

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const num = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
const SP = Prisma.raw(`AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'`);

/**
 * Contas a receber. Cada pagamento de venda (recebimento ou estorno no caixa) vira um recebível com a taxa e o
 * prazo da forma de pagamento: Pix e dinheiro caem na hora; cartão cai no prazo da maquininha, já sem a taxa.
 * Os recebíveis são criados sob demanda (sempre que o financeiro é consultado), então nunca ficam faltando.
 */
@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  /** Cria os recebíveis que faltam, cancela os pares venda/estorno que nem chegaram a cair e dá baixa no que já caiu. */
  async sync(tenantId: string) {
    await this.ledger.ensure(tenantId);
    const hoje = asDate(todayBR());
    await this.prisma.$executeRaw`
      INSERT INTO receivable (id, tenant_id, store_id, movement_id, sale_id, method_id, kind, description, gross, fee, net, sale_date, due_date, status, received_date, received_amount)
      SELECT gen_random_uuid()::text, m.tenant_id, cs.store_id, m.id, m.sale_id, m.method_id,
             CASE WHEN m.type = 'estorno' THEN 'estorno' ELSE 'venda' END,
             CASE WHEN s.number IS NULL THEN COALESCE(NULLIF(m.note, ''), 'Recebimento no caixa')
                  WHEN m.type = 'estorno' THEN 'Estorno da venda nº ' || s.number ELSE 'Venda nº ' || s.number END,
             m.amount, f.fee, m.amount - f.fee, x.d, x.d + pm.settle_days,
             CASE WHEN pm.settle_days = 0 THEN 'recebido' ELSE 'aberto' END,
             CASE WHEN pm.settle_days = 0 THEN x.d END,
             CASE WHEN pm.settle_days = 0 THEN m.amount - f.fee END
        FROM cash_movement m
        JOIN cash_session cs ON cs.id = m.session_id
        JOIN payment_method pm ON pm.id = m.method_id
        LEFT JOIN sale s ON s.id = m.sale_id
        CROSS JOIN LATERAL (SELECT (m.created_at ${SP})::date AS d) x
        CROSS JOIN LATERAL (SELECT COALESCE((SELECT (e->>'feePct')::numeric FROM jsonb_array_elements(pm.installment_fees) e
                                             WHERE m.installments BETWEEN (e->>'from')::int AND (e->>'to')::int ORDER BY (e->>'from')::int LIMIT 1), pm.fee_pct) AS pct) t
        CROSS JOIN LATERAL (SELECT CASE WHEN m.amount > 0 THEN ROUND(m.amount * t.pct / 100 + pm.fee_fixed, 2) ELSE 0 END AS fee) f
       WHERE m.tenant_id = ${tenantId} AND m.type IN ('recebimento', 'estorno') AND m.method_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM receivable r WHERE r.movement_id = m.id)
      ON CONFLICT (movement_id) DO NOTHING`;
    // Venda cancelada antes do dinheiro cair: a venda e o estorno se anulam.
    await this.prisma.$executeRaw`
      WITH pares AS (
        SELECT r.id AS a, re.id AS b FROM receivable re
          JOIN cash_movement e ON e.id = re.movement_id
          JOIN receivable r ON r.movement_id = e.reverses_id
         WHERE re.tenant_id = ${tenantId} AND re.kind = 'estorno' AND re.status = 'aberto' AND r.status = 'aberto')
      UPDATE receivable SET status = 'cancelado', note = 'Venda cancelada antes de cair'
       WHERE id IN (SELECT a FROM pares UNION SELECT b FROM pares)`;
    // Formas que não exigem conferir o extrato: baixa sozinha no dia previsto.
    await this.prisma.$executeRaw`
      UPDATE receivable r SET status = 'recebido', received_date = r.due_date, received_amount = r.net
        FROM payment_method pm
       WHERE r.method_id = pm.id AND r.tenant_id = ${tenantId} AND r.status = 'aberto' AND NOT pm.reconcile AND r.due_date <= ${hoje}`;
    await this.ledger.syncReceivables(tenantId);
  }

  async summary(ctx: RequestContext): Promise<ReceivablesSummary> {
    await this.sync(ctx.tenantId);
    const t = ctx.tenantId;
    const hoje = todayBR();
    const store = this.storeSql(ctx);
    const [tot] = await this.prisma.$queryRaw<Array<{ today: Prisma.Decimal; next7: Prisma.Decimal; next30: Prisma.Decimal; overdue: Prisma.Decimal; open: Prisma.Decimal }>>`
      SELECT COALESCE(SUM(net) FILTER (WHERE due_date = ${asDate(hoje)}), 0) AS today,
             COALESCE(SUM(net) FILTER (WHERE due_date >= ${asDate(hoje)} AND due_date <= ${asDate(addDays(hoje, 7))}), 0) AS next7,
             COALESCE(SUM(net) FILTER (WHERE due_date >= ${asDate(hoje)} AND due_date <= ${asDate(addDays(hoje, 30))}), 0) AS next30,
             COALESCE(SUM(net) FILTER (WHERE due_date < ${asDate(hoje)}), 0) AS overdue,
             COALESCE(SUM(net), 0) AS open
        FROM receivable r WHERE tenant_id = ${t} AND status = 'aberto' AND NOT forecast ${store}`;
    const [prev] = await this.prisma.$queryRaw<Array<{ v: Prisma.Decimal }>>`SELECT COALESCE(SUM(net), 0) AS v FROM receivable r WHERE tenant_id = ${t} AND status = 'aberto' AND forecast ${store}`;
    const [fees] = await this.prisma.$queryRaw<Array<{ fee: Prisma.Decimal }>>`
      SELECT COALESCE(SUM(fee), 0) AS fee FROM receivable r WHERE tenant_id = ${t} AND kind = 'venda' AND status <> 'cancelado' AND sale_date >= ${asDate(hoje.slice(0, 8) + '01')} ${store}`;
    const metodos = await this.prisma.$queryRaw<Array<{ name: string | null; open: Prisma.Decimal; overdue: Prisma.Decimal; next: Date | null }>>`
      SELECT pm.name, SUM(r.net) AS open, COALESCE(SUM(r.net) FILTER (WHERE r.due_date < ${asDate(hoje)}), 0) AS overdue, MIN(r.due_date) FILTER (WHERE r.due_date >= ${asDate(hoje)}) AS next
        FROM receivable r LEFT JOIN payment_method pm ON pm.id = r.method_id
       WHERE r.tenant_id = ${t} AND r.status = 'aberto' AND NOT r.forecast ${store}
       GROUP BY pm.name ORDER BY 2 DESC`;
    return {
      today: num(tot?.today),
      next7: num(tot?.next7),
      next30: num(tot?.next30),
      overdue: num(tot?.overdue),
      open: num(tot?.open),
      feesMonth: num(fees?.fee),
      forecast: num(prev?.v),
      byMethod: metodos.map((m) => ({ name: m.name ?? 'Avulso', open: num(m.open), overdue: num(m.overdue), nextDate: day(m.next) })),
    };
  }

  private storeSql(ctx: RequestContext) {
    return ctx.storeIds.length ? Prisma.sql`AND (r.store_id IS NULL OR r.store_id IN (${Prisma.join(ctx.storeIds)}))` : Prisma.empty;
  }

  async list(ctx: RequestContext, q: ReceivableQuery): Promise<Receivable[]> {
    await this.sync(ctx.tenantId);
    const hoje = asDate(todayBR());
    const where: Prisma.ReceivableWhereInput = { tenantId: ctx.tenantId };
    if (ctx.storeIds.length) where.OR = [{ storeId: null }, { storeId: { in: ctx.storeIds } }];
    if (q.status === 'vencido') Object.assign(where, { status: 'aberto', dueDate: { lt: hoje } });
    else if (q.status !== 'todos') where.status = q.status;
    const campoData = q.status === 'recebido' ? 'receivedDate' : 'dueDate';
    if (q.from || q.to) (where as Record<string, unknown>)[campoData] = { ...(q.from ? { gte: asDate(q.from) } : {}), ...(q.to ? { lte: asDate(q.to) } : {}), ...(q.status === 'vencido' ? { lt: hoje } : {}) };
    if (q.methodId) where.methodId = q.methodId;
    if (q.kind !== 'todos') where.forecast = q.kind === 'previsao';
    if (q.search?.trim()) where.description = { contains: q.search.trim(), mode: 'insensitive' };
    const rows = await this.prisma.receivable.findMany({ where, orderBy: [{ dueDate: q.status === 'recebido' ? 'desc' : 'asc' }, { createdAt: 'asc' }], take: 1000 });
    const metodos = new Map((await this.prisma.paymentMethod.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, name: true } })).map((m) => [m.id, m.name]));
    const vendas = new Map((await this.prisma.sale.findMany({ where: { id: { in: rows.map((r) => r.saleId).filter((x): x is string => !!x) } }, select: { id: true, channel: true } })).map((s) => [s.id, s.channel]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as Receivable['kind'],
      description: r.description,
      methodName: r.methodId ? (metodos.get(r.methodId) ?? null) : null,
      channel: r.saleId ? ((SALE_CHANNELS as Record<string, string>)[vendas.get(r.saleId) ?? ''] ?? null) : null,
      gross: num(r.gross),
      fee: num(r.fee),
      net: num(r.net),
      saleDate: day(r.saleDate)!,
      dueDate: day(r.dueDate)!,
      status: r.status as Receivable['status'],
      receivedDate: day(r.receivedDate),
      receivedAmount: r.receivedAmount == null ? null : num(r.receivedAmount),
      note: r.note,
      forecast: r.forecast,
      groupId: r.groupId,
      installment: r.installment,
      installments: r.installments,
    }));
  }

  /** Conferiu o extrato: dá baixa (um valor diferente só vale com um item). */
  async settle(ctx: RequestContext, d: ReceivableSettleInput) {
    const rows = await this.prisma.receivable.findMany({ where: { tenantId: ctx.tenantId, id: { in: d.ids } } });
    if (rows.length !== new Set(d.ids).size) throw new NotFoundError('RECEIVABLE_NOT_FOUND', 'Algum recebível não foi encontrado.');
    if (rows.some((r) => r.status !== 'aberto')) throw new ConflictError('RECEIVABLE_NOT_OPEN', 'Algum item já foi recebido ou cancelado.');
    if (d.accountId) await this.ledger.account(ctx.tenantId, d.accountId);
    if (d.amount !== undefined && rows.length > 1) throw new ConflictError('AMOUNT_SINGLE', 'Valor diferente só dá para informar recebendo um item por vez.');
    await this.prisma.$transaction(
      rows.map((r) =>
        this.prisma.receivable.update({ where: { id: r.id }, data: { status: 'recebido', forecast: false, receivedDate: asDate(d.receivedDate), receivedAmount: d.amount ?? r.net, ...(d.accountId ? { accountId: d.accountId } : {}), ...(d.note ? { note: d.note } : {}) } }),
      ),
    );
    await this.ledger.syncReceivables(ctx.tenantId);
    await this.audit.record(ctx, 'receivable.settle', 'receivable', rows.length === 1 ? rows[0]!.id : null, { quantidade: rows.length, data: d.receivedDate, valor: d.amount ?? null });
    return { ok: true, received: rows.length };
  }

  async reopen(ctx: RequestContext, id: string) {
    const r = await this.prisma.receivable.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!r) throw new NotFoundError('RECEIVABLE_NOT_FOUND', 'Recebível não encontrado.');
    if (r.status !== 'recebido') throw new ConflictError('RECEIVABLE_NOT_RECEIVED', 'Só dá para desfazer o que foi recebido.');
    const metodo = r.methodId ? await this.prisma.paymentMethod.findUnique({ where: { id: r.methodId }, select: { reconcile: true, settleDays: true } }) : null;
    if (metodo && (!metodo.reconcile || metodo.settleDays === 0) && r.dueDate <= asDate(todayBR())) throw new ConflictError('AUTO_SETTLED', 'Esta forma de pagamento dá baixa sozinha. Para conferir pelo extrato, ligue "Conferir extrato" em Taxas e prazos.');
    await this.prisma.receivable.update({ where: { id }, data: { status: 'aberto', receivedDate: null, receivedAmount: null } });
    await this.ledger.syncReceivables(ctx.tenantId);
    await this.audit.record(ctx, 'receivable.reopen', 'receivable', id, {});
    return { ok: true };
  }

  /** Recebimento avulso; com repetição, um por mês (mesmo valor, ou o total parcelado). */
  async createManual(ctx: RequestContext, d: ReceivableManualInput) {
    const conta = d.chartAccountId ? (await this.ledger.postable(ctx.tenantId, d.chartAccountId)).id : ((await this.ledger.byCode(ctx.tenantId, '1.3'))?.id ?? null);
    const n = d.repeat ?? 1;
    const datas = monthlyDueDates(d.dueDate, n);
    const valores = d.split === 'parcelar' ? splitAmount(d.amount, n) : datas.map(() => d.amount);
    const grupo = n > 1 ? randomUUID() : null;
    const criados = await this.prisma.$transaction(
      datas.map((due, i) =>
        this.prisma.receivable.create({
          data: {
            tenantId: ctx.tenantId,
            kind: 'avulso',
            description: n > 1 ? `${d.description} (${i + 1}/${n})` : d.description,
            gross: valores[i]!,
            net: valores[i]!,
            saleDate: asDate(todayBR()),
            dueDate: asDate(due),
            note: d.note ?? null,
            chartAccountId: conta,
            forecast: d.forecast ?? false,
            groupId: grupo,
            installment: grupo ? i + 1 : null,
            installments: grupo ? n : null,
          },
        }),
      ),
    );
    await this.audit.record(ctx, 'receivable.create', 'receivable', criados[0]!.id, { valor: d.amount, parcelas: n, previsao: d.forecast ?? false });
    return { id: criados[0]!.id, ids: criados.map((c) => c.id) };
  }

  private async alvoParcelas(ctx: RequestContext, id: string, scope: InstallmentScope) {
    const r = await this.prisma.receivable.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!r) throw new NotFoundError('RECEIVABLE_NOT_FOUND', 'Recebível não encontrado.');
    if (r.kind !== 'avulso') throw new ConflictError('RECEIVABLE_FROM_SALE', 'Recebível de venda segue a venda: cancele ou estorne a venda.');
    if (scope === 'uma' || !r.groupId) return { r, ids: [r.id] };
    const irmas = await this.prisma.receivable.findMany({ where: { tenantId: ctx.tenantId, groupId: r.groupId, ...(scope === 'proximas' ? { OR: [{ installment: { gte: r.installment ?? 0 } }, { id: r.id }] } : {}) }, select: { id: true } });
    return { r, ids: irmas.map((x) => x.id) };
  }

  /** Exclui de vez uma parcela, as próximas ou todas (as já recebidas ficam: desfaça o recebimento antes). */
  async deleteManual(ctx: RequestContext, id: string, scope: InstallmentScope) {
    const { r, ids } = await this.alvoParcelas(ctx, id, scope);
    const recebidas = await this.prisma.receivable.count({ where: { id: { in: ids }, status: 'recebido' } });
    if (scope === 'uma' && recebidas) throw new ConflictError('RECEIVABLE_RECEIVED', 'Já foi recebido. Desfaça o recebimento antes de excluir.');
    const x = await this.prisma.receivable.deleteMany({ where: { id: { in: ids }, tenantId: ctx.tenantId, status: { not: 'recebido' } } });
    await this.audit.record(ctx, 'receivable.delete', 'receivable', id, { descricao: r.description, parcelas: x.count, escopo: scope, recebidasMantidas: recebidas });
    return { deleted: x.count, keptReceived: recebidas };
  }

  /** Edita valor, vencimento, descrição ou previsão das parcelas em aberto. */
  async editManual(ctx: RequestContext, id: string, d: EntryEditInput) {
    const { r, ids } = await this.alvoParcelas(ctx, id, d.scope);
    const abertas = await this.prisma.receivable.findMany({ where: { id: { in: ids }, status: 'aberto' } });
    if (!abertas.length) throw new ConflictError('RECEIVABLE_NOT_OPEN', 'Só dá para editar o que está a receber.');
    const passo = d.dueDate ? Math.round((Date.parse(`${d.dueDate}T12:00:00Z`) - Date.parse(`${day(r.dueDate)}T12:00:00Z`)) / 86_400_000) : 0;
    await this.prisma.$transaction(
      abertas.map((a) =>
        this.prisma.receivable.update({
          where: { id: a.id },
          data: {
            ...(d.amount !== undefined ? { gross: d.amount, net: d.amount } : {}),
            ...(d.forecast !== undefined ? { forecast: d.forecast } : {}),
            ...(passo ? { dueDate: asDate(addDays(day(a.dueDate)!, passo)) } : {}),
            ...(d.description ? { description: a.installment && a.installments ? `${d.description} (${a.installment}/${a.installments})` : d.description } : {}),
          },
        }),
      ),
    );
    await this.audit.record(ctx, 'receivable.edit', 'receivable', id, { ...d, parcelas: abertas.length });
    return { ok: true, updated: abertas.length };
  }

  /** A previsão virou real. */
  confirmManual(ctx: RequestContext, id: string, d: ForecastConfirmInput) {
    return this.editManual(ctx, id, { ...d, forecast: false });
  }

  async cancelManual(ctx: RequestContext, id: string) {
    const r = await this.prisma.receivable.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!r) throw new NotFoundError('RECEIVABLE_NOT_FOUND', 'Recebível não encontrado.');
    if (r.kind !== 'avulso') throw new ConflictError('RECEIVABLE_FROM_SALE', 'Recebível de venda some sozinho quando a venda é cancelada.');
    if (r.status !== 'aberto') throw new ConflictError('RECEIVABLE_NOT_OPEN', 'Só dá para cancelar o que está a receber.');
    await this.prisma.receivable.update({ where: { id }, data: { status: 'cancelado' } });
    return { ok: true };
  }

  // ───────────── Taxas e prazos ─────────────

  async fees(ctx: RequestContext): Promise<PaymentMethodFees[]> {
    await this.ledger.ensure(ctx.tenantId);
    const ms = await this.prisma.paymentMethod.findMany({ where: { tenantId: ctx.tenantId }, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    return ms.map((m) => ({ id: m.id, name: m.name, kind: m.kind, active: m.active, feePct: num(m.feePct), feeFixed: num(m.feeFixed), settleDays: m.settleDays, reconcile: m.reconcile, accountId: m.accountId, installmentFees: (m.installmentFees as unknown as InstallmentFee[]) ?? [], maxInstallments: m.maxInstallments }));
  }

  /** Cria uma forma de pagamento (ex.: a segunda maquininha). */
  async createMethod(ctx: RequestContext, d: { name: string; kind: string }) {
    if (await this.prisma.paymentMethod.count({ where: { tenantId: ctx.tenantId, name: d.name } })) throw new ConflictError('METHOD_EXISTS', 'Já existe uma forma de pagamento com esse nome.');
    const conta = await this.prisma.financialAccount.findFirst({ where: { tenantId: ctx.tenantId, active: true, kind: d.kind === 'dinheiro' ? 'caixa' : 'banco' }, orderBy: { createdAt: 'asc' } });
    const m = await this.prisma.paymentMethod.create({ data: { tenantId: ctx.tenantId, name: d.name, kind: d.kind, settleDays: d.kind === 'credito' || d.kind === 'debito' ? 1 : 0, accountId: conta?.id ?? null } });
    await this.audit.record(ctx, 'payment_method.create', 'payment_method', m.id, d);
    return { id: m.id };
  }

  async updateMethod(ctx: RequestContext, id: string, d: { name: string; active: boolean }) {
    const m = await this.prisma.paymentMethod.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!m) throw new NotFoundError('METHOD_NOT_FOUND', 'Forma de pagamento não encontrada.');
    if (d.name !== m.name && (await this.prisma.paymentMethod.count({ where: { tenantId: ctx.tenantId, name: d.name } }))) throw new ConflictError('METHOD_EXISTS', 'Já existe uma forma de pagamento com esse nome.');
    await this.prisma.paymentMethod.update({ where: { id }, data: { name: d.name, active: d.active } });
    await this.audit.record(ctx, 'payment_method.update', 'payment_method', id, d);
    return { ok: true };
  }

  /** Salva as taxas e recalcula o que ainda está a receber (o que já caiu não muda). */
  async saveFees(ctx: RequestContext, d: PaymentFeesInput) {
    const ids = d.methods.map((m) => m.id);
    const existentes = await this.prisma.paymentMethod.count({ where: { tenantId: ctx.tenantId, id: { in: ids } } });
    if (existentes !== ids.length) throw new NotFoundError('METHOD_NOT_FOUND', 'Forma de pagamento não encontrada.');
    const contas = [...new Set(d.methods.map((m) => m.accountId).filter((x): x is string => !!x))];
    if (contas.length && (await this.prisma.financialAccount.count({ where: { tenantId: ctx.tenantId, id: { in: contas } } })) !== contas.length) throw new NotFoundError('METHOD_ACCOUNT', 'Conta financeira não encontrada.');
    await this.prisma.$transaction(async (tx) => {
      for (const m of d.methods) {
        await tx.paymentMethod.update({ where: { id: m.id }, data: { feePct: m.feePct, feeFixed: m.feeFixed, settleDays: m.settleDays, reconcile: m.reconcile, ...(m.accountId !== undefined ? { accountId: m.accountId } : {}), ...(m.installmentFees ? { installmentFees: m.installmentFees } : {}), ...(m.maxInstallments ? { maxInstallments: m.maxInstallments } : {}) } });
        await tx.$executeRaw`
          UPDATE receivable SET fee = f.fee, net = gross - f.fee, due_date = sale_date + ${m.settleDays}::int
            FROM (SELECT r.id AS rid, CASE WHEN r.gross > 0 THEN ROUND(r.gross * COALESCE((SELECT (e->>'feePct')::numeric FROM jsonb_array_elements(${JSON.stringify(m.installmentFees ?? [])}::jsonb) e
                         WHERE COALESCE(cm.installments, 1) BETWEEN (e->>'from')::int AND (e->>'to')::int ORDER BY (e->>'from')::int LIMIT 1), ${m.feePct}::numeric) / 100 + ${m.feeFixed}::numeric, 2) ELSE 0 END AS fee
                    FROM receivable r LEFT JOIN cash_movement cm ON cm.id = r.movement_id WHERE r.method_id = ${m.id} AND r.status = 'aberto') f
           WHERE id = f.rid`;
      }
    });
    await this.audit.record(ctx, 'payment_method.fees', 'payment_method', null, { formas: d.methods.length });
    await this.sync(ctx.tenantId);
    return this.fees(ctx);
  }

  // ───────────── Configuração do DRE ─────────────

  async config(tenantId: string): Promise<FinanceConfig> {
    const s = await this.prisma.tenantSetting.findUnique({ where: { tenantId }, select: { financeConfig: true } });
    return financeConfigSchema.parse(s?.financeConfig ?? {});
  }

  async saveConfig(ctx: RequestContext, d: FinanceConfig) {
    await this.prisma.tenantSetting.upsert({ where: { tenantId: ctx.tenantId }, create: { tenantId: ctx.tenantId, financeConfig: d }, update: { financeConfig: d } });
    await this.audit.record(ctx, 'finance.config', 'tenant_setting', null, d);
    return d;
  }

}
