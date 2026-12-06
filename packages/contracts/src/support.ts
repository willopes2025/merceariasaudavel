import { z } from 'zod';

/** Chamados de suporte para a Wide (vão para o Hub, hub.wideic.com). */
export const SUPPORT_CATEGORIES = { duvida: 'Dúvida', erro: 'Algo não funciona', melhoria: 'Pedido de melhoria', acesso: 'Acesso e usuários', financeiro: 'Financeiro da Wide', outro: 'Outro' } as const;
export type SupportCategory = keyof typeof SUPPORT_CATEGORIES;
export const SUPPORT_STATUS = { enviando: 'Enviando para a Wide', aberto: 'Aberto', andamento: 'Em atendimento', aguardando_cliente: 'Aguardando você', resolvido: 'Resolvido', fechado: 'Fechado' } as const;
export type SupportStatus = keyof typeof SUPPORT_STATUS;

export const supportTicketSchema = z.object({
  subject: z.string().trim().min(4, 'Escreva o assunto').max(120),
  description: z.string().trim().min(10, 'Conte um pouco mais (o que aconteceu, em qual tela)').max(8000),
  category: z.enum(Object.keys(SUPPORT_CATEGORIES) as [SupportCategory, ...SupportCategory[]]).default('duvida'),
  urgent: z.boolean().default(false),
});
export type SupportTicketInput = z.infer<typeof supportTicketSchema>;
export const supportReplySchema = z.object({ text: z.string().trim().min(1, 'Escreva a mensagem').max(8000) });

export interface SupportMessageRow {
  id: string;
  author: 'loja' | 'wide';
  name: string | null;
  text: string;
  /** Mensagem da loja que ainda não chegou ao Hub. */
  pending: boolean;
  createdAt: string;
}
export interface SupportTicketRow {
  id: string;
  number: number;
  hubNumber: number | null;
  subject: string;
  category: SupportCategory;
  urgent: boolean;
  status: SupportStatus;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  /** Última resposta é da Wide e a loja ainda não viu? (simples: status aguardando_cliente) */
  lastFromWide: boolean;
}
export interface SupportTicketDetail extends SupportTicketRow {
  description: string;
  messages: SupportMessageRow[];
  hubSyncedAt: string | null;
}
