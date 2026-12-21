import { z } from 'zod';

/** Conciliação bancária, orçamento, auditoria, comissão de vendedor, importação e disparos. */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const mesRef = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido');
const valor = z.preprocess((v) => (typeof v === 'string' ? Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v || 0) : v), z.number().min(0).max(100_000_000));

// ───────────── Conciliação bancária ─────────────

export const ofxImportSchema = z.object({ content: z.string().min(20, 'Arquivo vazio').max(5_000_000, 'Arquivo grande demais (até 5 MB)') });
export const bankLineActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('match'), entryId: z.string().uuid() }),
  /** Baixa uma conta a pagar em aberto com a data e a conta do banco. */
  z.object({ action: z.literal('pay'), payableId: z.string().uuid() }),
  /** Lança o que o sistema não conhecia: despesa/receita numa conta do plano, ou só um ajuste de saldo. */
  z.object({ action: z.literal('create'), chartAccountId: z.string().uuid().nullish(), description: z.string().trim().max(150).optional() }),
  z.object({ action: z.literal('ignore') }),
  z.object({ action: z.literal('undo') }),
]);
export type BankLineAction = z.infer<typeof bankLineActionSchema>;

export interface BankLine {
  id: string;
  date: string;
  amount: number;
  memo: string;
  status: 'pendente' | 'conciliado' | 'ignorado';
  /** Lançamento do sistema com que foi conciliada. */
  entry: { id: string; date: string; description: string } | null;
  /** Para as pendentes: lançamentos do sistema e contas em aberto com o mesmo valor. */
  entryOptions: Array<{ id: string; date: string; description: string }>;
  payableOptions: Array<{ id: string; dueDate: string; description: string }>;
}
export interface Reconciliation {
  lines: BankLine[];
  pending: number;
  matched: number;
  ignored: number;
  /** Lançamentos do sistema no período que não apareceram no banco. */
  missingInBank: Array<{ id: string; date: string; amount: number; description: string }>;
}

// ───────────── Orçamento ─────────────

export const budgetSaveSchema = z.object({
  month: mesRef,
  items: z.array(z.object({ key: z.string().min(1).max(80), amount: valor })).max(500),
  /** Repete os mesmos valores nos meses seguintes do ano. */
  copyToYearEnd: z.boolean().default(false),
});
export type BudgetSaveInput = z.infer<typeof budgetSaveSchema>;

export interface BudgetRow {
  /** Linha do DRE (acc_<id> = conta do plano). */
  key: string;
  label: string;
  code: string | null;
  /** Grupo do DRE em que a linha fica. */
  group: string;
  /** Receita soma; o resto diminui o resultado. */
  sign: 1 | -1;
  budget: number;
  actual: number;
}
export interface BudgetReport {
  month: string;
  rows: BudgetRow[];
  resultBudget: number;
  resultActual: number;
}

// ───────────── Auditoria ─────────────

export const auditQuery = z.object({
  from: isoDate,
  to: isoDate,
  userId: z.string().uuid().optional(),
  entity: z.string().max(60).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type AuditQuery = z.infer<typeof auditQuery>;
export interface AuditRow {
  id: string;
  at: string;
  userName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  data: unknown;
}
export interface AuditPage {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
  entities: string[];
  users: Array<{ id: string; name: string }>;
}

// ───────────── Comissão de vendedor ─────────────

export interface SellerCommissionRow {
  userId: string;
  name: string;
  employeeId: string | null;
  sales: number;
  total: number;
  /** Percentual aplicado (o da faixa atingida ou o do cadastro). Com vários meses no período, o médio. */
  pct: number;
  commission: number;
  /** Faixa atingida em cada mês do período (ex.: "nov: Ouro"). */
  tiers: string[];
}

/** Comissão por faixa de meta: quem bate a faixa no mês ganha o percentual dela sobre tudo que vendeu no mês. */
export const commissionConfigSchema = z.object({
  /** vendedor = cada pessoa contra as faixas; loja = o total da loja decide a faixa de todo mundo. */
  scope: z.enum(['vendedor', 'loja']).default('vendedor'),
  tiers: z
    .array(z.object({ name: z.string().trim().min(1).max(30), target: valor, pct: z.preprocess((v) => (typeof v === 'string' ? Number(v.replace(',', '.') || 0) : v), z.number().min(0).max(50)) }))
    .max(8)
    .default([]),
});
export type CommissionConfig = z.infer<typeof commissionConfigSchema>;

/** Partes do sistema que a loja usa. O que está desligado some do menu. */
export const modulesSchema = z.object({
  /** Clube: preço de membro e cashback no caixa, no app e na loja online. */
  clube: z.boolean().default(true),
  /** Tela de preparo (shakes, sorvetes, pedidos do app). */
  preparo: z.boolean().default(true),
  /** Totem de autoatendimento. */
  totem: z.boolean().default(true),
});
export type Modules = z.infer<typeof modulesSchema>;

// ───────────── Importação por planilha ─────────────

export const importSchema = z.object({
  kind: z.enum(['produtos', 'clientes']),
  /** Linhas já lidas da planilha: cada uma é { coluna: valor }. */
  rows: z.array(z.record(z.string().max(500))).min(1, 'Planilha vazia').max(5000, 'Até 5.000 linhas por vez'),
  /** Só confere, não grava. */
  dryRun: z.boolean().default(true),
});
export type ImportInput = z.infer<typeof importSchema>;
export interface ImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  errors: Array<{ line: number; message: string }>;
}
export const IMPORT_COLUMNS = {
  produtos: ['nome', 'codigo', 'codigo_barras', 'categoria', 'preco', 'preco_membro', 'custo', 'estoque', 'ncm', 'unidade'],
  clientes: ['nome', 'telefone', 'email', 'cpf', 'nascimento', 'membro'],
} as const;

// ───────────── Disparos ─────────────

export const BROADCAST_SEGMENTS = {
  todos: 'Todos os clientes',
  membros: 'Membros do clube',
  nao_membros: 'Quem ainda não é membro',
  sumidos: 'Sumidos (sem comprar há X dias)',
  recentes: 'Compraram nos últimos X dias',
  aniversariantes: 'Aniversariantes do mês',
  com_cashback: 'Com cashback para usar',
  funil: 'Cards de um funil (envio em lote)',
} as const;
export type BroadcastSegmentKind = keyof typeof BROADCAST_SEGMENTS;

export const broadcastSegmentSchema = z.object({
  kind: z.enum(Object.keys(BROADCAST_SEGMENTS) as [BroadcastSegmentKind, ...BroadcastSegmentKind[]]),
  days: z.coerce.number().int().min(1).max(730).default(60),
  /** Só quem comprou algo desta categoria. */
  categoryId: z.string().uuid().nullish(),
  /** Envio em lote: os cards em aberto destas etapas do funil. */
  funnelId: z.string().uuid().nullish(),
  stageIds: z.array(z.string().uuid()).max(20).default([]),
});
export type BroadcastSegment = z.infer<typeof broadcastSegmentSchema>;

/** Anexo de mensagem (foto, vídeo, áudio ou documento), em base64. Até 16 MB. */
export const WA_MEDIA_KINDS = { imagem: 'Foto', video: 'Vídeo', audio: 'Áudio', documento: 'Documento' } as const;
export type WaMediaKind = keyof typeof WA_MEDIA_KINDS;
export const WA_MEDIA_MAX = 16 * 1024 * 1024;
export const waMediaSchema = z.object({
  kind: z.enum(['imagem', 'video', 'audio', 'documento']),
  name: z.string().trim().min(1).max(160),
  mime: z.string().trim().min(3).max(120),
  /** Conteúdo em base64 (sem o prefixo data:). */
  data: z.string().min(4).max(Math.ceil((WA_MEDIA_MAX * 4) / 3) + 8),
});
export type WaMediaInput = z.infer<typeof waMediaSchema>;

/** Modelo de mensagem: texto (com {nome} e {cashback}) e, se quiser, um anexo. */
export const waTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Dê um nome ao modelo').max(80),
  text: z.string().trim().max(1500).default(''),
  /** Novo anexo; null tira o anexo; ausente mantém o que já tinha. */
  media: waMediaSchema.nullish(),
});
export type WaTemplateInput = z.infer<typeof waTemplateSchema>;
export interface WaTemplate {
  id: string;
  name: string;
  text: string;
  media: { kind: WaMediaKind; name: string; mime: string; size: number } | null;
  updatedAt: string;
}

/** Ritmo do disparo (o mesmo da Aritana): imita uma pessoa enviando para o número não ser bloqueado. */
export const broadcastPacingSchema = z
  .object({
    intervalMinS: z.coerce.number().int().min(5).max(3600),
    intervalMaxS: z.coerce.number().int().min(5).max(3600),
    /** Vazio = sem limite. */
    dailyLimit: z.coerce.number().int().min(1).max(5000).nullish(),
    start: z.string().regex(/^\d{2}:\d{2}$/),
    end: z.string().regex(/^\d{2}:\d{2}$/),
    /** 0 = domingo … 6 = sábado. */
    days: z.array(z.number().int().min(0).max(6)).min(1, 'Marque pelo menos um dia'),
    /** Envia X mensagens e pausa Y minutos. */
    batchSize: z.coerce.number().int().min(1).max(1000).nullish(),
    batchPauseMin: z.coerce.number().int().min(1).max(720).nullish(),
  })
  .refine((p) => p.intervalMaxS >= p.intervalMinS, { message: 'O intervalo máximo tem que ser maior que o mínimo', path: ['intervalMaxS'] })
  .refine((p) => p.end > p.start, { message: 'A hora de fim tem que ser depois da hora de início', path: ['end'] });
export type BroadcastPacing = z.infer<typeof broadcastPacingSchema>;
export const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

export const broadcastSchema = z
  .object({
    name: z.string().trim().min(2, 'Dê um nome ao disparo').max(80),
    /** Aceita {nome} (primeiro nome) e {cashback} (saldo). Com anexo pode ficar vazio (vai só o anexo). */
    message: z.string().trim().max(1500).default(''),
    segment: broadcastSegmentSchema,
    /** Modelo usado: se não vier anexo próprio, vai o anexo do modelo. */
    templateId: z.string().uuid().nullish(),
    media: waMediaSchema.nullish(),
    /** Começa sozinho nesta data/hora (ISO). */
    scheduledAt: z.string().datetime({ offset: true }).nullish(),
    /** Vazio = ritmo fixo (uma a cada poucos segundos). */
    pacing: broadcastPacingSchema.nullish(),
    /** Quando a pessoa responder, a IA atende. */
    aiOnReply: z.boolean().default(true),
  })
  .refine((d) => d.message.length >= 5 || !!d.media || !!d.templateId, { message: 'Escreva a mensagem ou anexe um arquivo', path: ['message'] });
export type BroadcastInput = z.infer<typeof broadcastSchema>;

export interface Broadcast {
  id: string;
  name: string;
  message: string;
  segment: BroadcastSegment;
  status: 'rascunho' | 'agendado' | 'enviando' | 'pausado' | 'concluido' | 'cancelado';
  scheduledAt: string | null;
  nextAt: string | null;
  pacing: BroadcastPacing | null;
  aiOnReply: boolean;
  total: number;
  sent: number;
  failed: number;
  createdAt: string;
  finishedAt: string | null;
  /** Anexo que foi junto. */
  media: { kind: WaMediaKind; name: string } | null;
  /** Vendas para quem recebeu, nos 7 dias depois do envio. */
  salesAfter: number;
  revenueAfter: number;
}
export interface BroadcastPreview {
  count: number;
  sample: Array<{ name: string; phone: string }>;
}
export interface AdsReport {
  rows: Array<{ source: string; campaign: string; signups: number; orders: number; revenue: number }>;
}

// ───────────── Central de avisos ─────────────

export interface Alert {
  key: string;
  /** urgente = precisa de ação hoje; atencao = olhar esta semana. */
  level: 'urgente' | 'atencao';
  title: string;
  detail: string;
  /** Tela onde se resolve. */
  path: string;
}

// ───────────── iFood ─────────────

export interface IfoodOrderRow {
  id: string;
  displayId: string;
  status: 'importado' | 'sem_cadastro' | 'cancelado' | 'concluido';
  customerName: string;
  createdAt: string;
  /** Quanto a cliente pagou no iFood. */
  total: number;
  /** Total da venda registrada aqui (pelos preços do sistema). */
  localTotal: number | null;
  items: Array<{ name: string; quantity: number; code: string | null; matched: boolean }>;
  delivery: string;
  /** Andamento do pedido na tela de preparo. */
  orderStatus: string | null;
  orderNumber: number | null;
  saleNumber: number | null;
  problem: string | null;
}
export interface IfoodStatus {
  /** off = sem chaves no servidor; teste = simulador. */
  provider: 'off' | 'ifood' | 'teste';
  storeName: string | null;
  lastPollAt: string | null;
  lastError: string | null;
  orders: IfoodOrderRow[];
}

// ───────────── Fluxo de pessoas (câmeras) ─────────────

export const trafficManualSchema = z.object({
  storeId: z.string().uuid(),
  day: isoDate,
  /** Pessoas que entraram em cada hora do dia (substitui o que havia nessas horas). */
  hours: z.array(z.object({ hour: z.number().int().min(0).max(23), entries: z.coerce.number().int().min(0).max(100_000) })).min(1).max(24),
});
export type TrafficManualInput = z.infer<typeof trafficManualSchema>;

export interface TrafficReport {
  /** Endereço para a câmera (ou o gravador) chamar a cada pessoa contada. Vazio = entrada automática desligada. */
  webhookUrl: string | null;
  lastCameraAt: string | null;
  totals: { entries: number; sales: number; conversion: number | null; revenue: number; ticket: number | null };
  days: Array<{ day: string; entries: number; sales: number; conversion: number | null; revenue: number }>;
  /** Média por hora do dia no período. */
  hours: Array<{ hour: number; entries: number; sales: number; conversion: number | null }>;
  peakHour: number | null;
}
