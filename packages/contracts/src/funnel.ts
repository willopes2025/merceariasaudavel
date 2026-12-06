import { z } from 'zod';

/**
 * Funil (CRM) no modelo da Aritana: funis que já vêm instalados e andam sozinhos conforme o que acontece no
 * sistema, cards ligados à cliente e à conversa do WhatsApp, linha do tempo, tarefas e gatilhos automáticos.
 */
export type FunnelKind = 'atendimento' | 'clientes' | 'parceiros' | 'outro';
export type StageOutcome = 'aberta' | 'ganho' | 'perdido';

export interface StageDef {
  key: string;
  name: string;
  color: string;
  outcome?: StageOutcome;
  /** O sistema move os cards para cá sozinho. */
  auto?: boolean;
}

export const FUNIS_PADRAO: Array<{ kind: Exclude<FunnelKind, 'outro'>; name: string; description: string; stages: StageDef[] }> = [
  {
    kind: 'atendimento',
    name: 'Atendimento e vendas',
    description: 'Toda conversa nova no WhatsApp vira card. Anda sozinho: a equipe ou a IA responde, o carrinho é enviado, a cliente compra.',
    stages: [
      { key: 'novo', name: 'Novo contato', color: '#8a9bb0', auto: true },
      { key: 'atendimento', name: 'Em atendimento', color: '#a68a64', auto: true },
      { key: 'pedido', name: 'Carrinho/pedido enviado', color: '#c49a5a', auto: true },
      { key: 'comprou', name: 'Comprou', color: '#4f8a5b', outcome: 'ganho', auto: true },
      { key: 'perdido', name: 'Sem interesse', color: '#b0574f', outcome: 'perdido' },
    ],
  },
  {
    kind: 'clientes',
    name: 'Relacionamento com clientes',
    description: 'Cada cliente que compra ganha um card e anda sozinha pelas compras: primeira compra, ativa, hora da recompra, sumida e inativa.',
    stages: [
      { key: 'primeira', name: 'Primeira compra', color: '#8a9bb0', auto: true },
      { key: 'ativa', name: 'Cliente ativa', color: '#4f8a5b', auto: true },
      { key: 'recompra', name: 'Hora da recompra', color: '#c49a5a', auto: true },
      { key: 'sumida', name: 'Sumida (60+ dias)', color: '#b0574f', auto: true },
      { key: 'inativa', name: 'Inativa (120+ dias)', color: '#5b5b5b', outcome: 'perdido', auto: true },
    ],
  },
  {
    kind: 'parceiros',
    name: 'Parceiros (nutris e personais)',
    description: 'Da prospecção à parceria. Quando o parceiro é cadastrado, o card vai para "Parceiro ativo"; sem indicar venda há 60 dias, vai para "Parado".',
    stages: [
      { key: 'prospeccao', name: 'Prospecção', color: '#8a9bb0' },
      { key: 'contato', name: 'Primeiro contato', color: '#a68a64' },
      { key: 'proposta', name: 'Proposta enviada', color: '#c49a5a' },
      { key: 'ativo', name: 'Parceiro ativo', color: '#4f8a5b', outcome: 'ganho', auto: true },
      { key: 'parado', name: 'Parado (sem indicar)', color: '#8a7f72', auto: true },
      { key: 'recusou', name: 'Não fechou', color: '#b0574f', outcome: 'perdido' },
    ],
  },
];

/** Etapas que o sistema move sozinho: card numa etapa criada pela equipe não é mexido. */
export const ETAPAS_AUTO: Record<string, string[]> = Object.fromEntries(FUNIS_PADRAO.map((f) => [f.kind, f.stages.filter((s) => s.auto).map((s) => s.key)]));

// ───────────── Card do lead no varejo ─────────────

/** Campos do negócio (card) para o varejo. Os da cliente (objetivo, clube, cashback) vêm da ficha dela. */
export const DEAL_FIELDS: Array<{ key: string; label: string; options?: string[]; showOnCard?: boolean }> = [
  { key: 'interesse', label: 'Produtos de interesse' },
  { key: 'como_conheceu', label: 'Como conheceu', options: ['Instagram', 'Indicação de amiga', 'Passou na loja', 'Google', 'iFood', 'Nutri ou personal', 'Anúncio', 'Outro'], showOnCard: true },
  { key: 'canal', label: 'Como prefere comprar', options: ['Na loja', 'WhatsApp com entrega', 'App', 'iFood', 'Retirada'] },
  { key: 'frequencia', label: 'Com que frequência compra', options: ['Toda semana', 'A cada 15 dias', 'Todo mês', 'De vez em quando', 'Primeira vez'] },
  { key: 'orcamento', label: 'Quanto costuma gastar', options: ['Até R$ 100', 'R$ 100 a 300', 'R$ 300 a 600', 'Mais de R$ 600'] },
];

/** Etiquetas sugeridas (a equipe pode escrever outras). */
export const DEAL_TAGS = ['Cliente VIP', 'Quer entrega', 'Pediu orçamento', 'Kit presente', 'Atacado', 'Reclamação', 'Parceiro indicou'];

// ───────────── Leitura ─────────────

export interface FunnelStageRow {
  id: string;
  name: string;
  color: string;
  position: number;
  outcome: StageOutcome;
  key: string | null;
  count: number;
  value: number;
}

export interface FunnelRow {
  id: string;
  name: string;
  kind: FunnelKind;
  description: string | null;
  stages: FunnelStageRow[];
}

export interface DealCard {
  id: string;
  funnelId: string;
  stageId: string;
  title: string;
  phone: string | null;
  customerId: string | null;
  partnerId: string | null;
  conversationId: string | null;
  assignedTo: string | null;
  assignedName: string | null;
  value: number;
  status: 'aberto' | 'ganho' | 'perdido';
  source: string | null;
  stageEnteredAt: string;
  createdAt: string;
  openTasks: number;
  lateTasks: number;
  unread: number;
  extra: Record<string, string>;
  tags: string[];
}

/** Resumo da cliente e das compras dela, no card. */
export interface DealCustomer {
  id: string;
  name: string;
  phone: string | null;
  goal: string | null;
  isMember: boolean;
  memberCode: string | null;
  cashback: number;
  birthDate: string | null;
  partnerName: string | null;
  purchases: number;
  totalSpent: number;
  avgTicket: number;
  lastPurchase: string | null;
  recentSales: Array<{ id: string; number: number; date: string; total: number; channel: string; items: string }>;
  repurchase: Array<{ productName: string; dueDate: string; late: boolean }>;
}

export interface CrmSummary {
  /** Conversas que pediram a equipe ou estão sem ninguém, aguardando. */
  waiting: number;
  mine: number;
  openConversations: number;
  lateTasks: number;
  openTasks: number;
}

export interface DealEventRow {
  id: string;
  kind: 'nota' | 'etapa' | 'sistema' | 'gatilho' | 'tarefa';
  text: string;
  userName: string | null;
  createdAt: string;
}

export interface DealTaskRow {
  id: string;
  title: string;
  dueAt: string | null;
  assignedTo: string | null;
  assignedName: string | null;
  doneAt: string | null;
  dealId: string;
  dealTitle?: string;
}

export interface DealDetail extends DealCard {
  lostReason: string | null;
  funnelName: string;
  customer: DealCustomer | null;
  customerName: string | null;
  partnerName: string | null;
  events: DealEventRow[];
  tasks: DealTaskRow[];
  /** Outros cards da mesma pessoa (em outros funis). */
  others: Array<{ id: string; funnelName: string; stageName: string; status: string }>;
}

// ───────────── Escrita ─────────────

export const dealCreateSchema = z.object({
  funnelId: z.string().uuid(),
  stageId: z.string().uuid().optional(),
  title: z.string().trim().min(2, 'Dê um nome ao card').max(120),
  phone: z.string().trim().max(30).optional().nullable(),
  customerId: z.string().uuid().optional().nullable(),
  value: z.coerce.number().min(0).max(10_000_000).default(0),
  assignedTo: z.string().uuid().optional().nullable(),
  note: z.string().trim().max(2000).optional(),
  conversationId: z.string().uuid().optional().nullable(),
});
export type DealCreateInput = z.infer<typeof dealCreateSchema>;

export const dealUpdateSchema = z.object({
  stageId: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  value: z.coerce.number().min(0).max(10_000_000).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  lostReason: z.string().trim().max(300).nullable().optional(),
  extra: z.record(z.string().max(40), z.string().trim().max(300)).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
  customerId: z.string().uuid().nullable().optional(),
});
export type DealUpdateInput = z.infer<typeof dealUpdateSchema>;

export const dealNoteSchema = z.object({ text: z.string().trim().min(1, 'Escreva a nota').max(4000) });

export const dealTaskSchema = z.object({
  title: z.string().trim().min(2, 'Descreva a tarefa').max(200),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  assignedTo: z.string().uuid().nullable().optional(),
});
export type DealTaskInput = z.infer<typeof dealTaskSchema>;

export const stageSaveSchema = z.object({
  stages: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1, 'Nome da etapa').max(60),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        outcome: z.enum(['aberta', 'ganho', 'perdido']),
      }),
    )
    .min(2, 'O funil precisa de pelo menos 2 etapas')
    .max(15),
});
export type StageSaveInput = z.infer<typeof stageSaveSchema>;

export const funnelCreateSchema = z.object({ name: z.string().trim().min(2).max(60) });

// ───────────── Gatilhos ─────────────

export const TRIGGER_EVENTS = {
  card_criado: 'Quando um card é criado no funil',
  entrou_etapa: 'Quando o card entra na etapa',
  sem_resposta: 'Quando a cliente não responde há X horas',
} as const;
export type TriggerEvent = keyof typeof TRIGGER_EVENTS;

export const triggerActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('esperar'), minutes: z.coerce.number().int().min(1).max(60 * 24 * 60) }),
  z.object({ type: z.literal('enviar_whatsapp'), text: z.string().trim().min(1, 'Escreva a mensagem').max(2000) }),
  z.object({ type: z.literal('mover_etapa'), stageId: z.string().uuid() }),
  z.object({ type: z.literal('criar_tarefa'), title: z.string().trim().min(2).max(200), dueHours: z.coerce.number().int().min(0).max(24 * 60).default(24) }),
  z.object({ type: z.literal('atribuir'), userId: z.string().uuid() }),
  z.object({ type: z.literal('nota'), text: z.string().trim().min(1).max(2000) }),
]);
export type TriggerAction = z.infer<typeof triggerActionSchema>;

export const TRIGGER_ACTIONS: Record<TriggerAction['type'], string> = {
  esperar: 'Esperar',
  enviar_whatsapp: 'Mandar mensagem no WhatsApp',
  mover_etapa: 'Mover para a etapa',
  criar_tarefa: 'Criar tarefa',
  atribuir: 'Passar para a pessoa',
  nota: 'Anotar no card',
};

export const triggerSaveSchema = z
  .object({
    funnelId: z.string().uuid(),
    stageId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2, 'Dê um nome ao gatilho').max(80),
    event: z.enum(['card_criado', 'entrou_etapa', 'sem_resposta']),
    hours: z.coerce.number().int().min(1).max(24 * 30).nullable().optional(),
    actions: z.array(triggerActionSchema).min(1, 'Adicione pelo menos uma ação').max(12),
    active: z.boolean().default(false),
  })
  .refine((d) => d.event !== 'entrou_etapa' || !!d.stageId, { message: 'Escolha a etapa', path: ['stageId'] })
  .refine((d) => d.event !== 'sem_resposta' || !!d.hours, { message: 'Diga quantas horas sem resposta', path: ['hours'] });
export type TriggerSaveInput = z.infer<typeof triggerSaveSchema>;

export interface TriggerRow extends Omit<TriggerSaveInput, 'stageId' | 'hours'> {
  id: string;
  stageId: string | null;
  hours: number | null;
  runs: { pendentes: number; feitos: number; erros: number };
}

/** Variáveis da mensagem: {nome}, {primeiro_nome}. */
export function preencherMensagem(texto: string, d: { nome: string }): string {
  const primeiro = d.nome.trim().split(/\s+/)[0] ?? '';
  return texto.replace(/\{nome\}/g, d.nome.trim()).replace(/\{primeiro_nome\}/g, primeiro);
}
