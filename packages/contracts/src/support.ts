import { z } from 'zod';

/** Chamados de suporte para a Wide: vivem no Hub (hub.wideic.com); o sistema só mostra e responde pela ponte. */
export const SUPPORT_CATEGORIES = { duvida: 'Dúvida', erro: 'Algo não funciona', melhoria: 'Pedido de melhoria', acesso: 'Acesso e usuários', financeiro: 'Financeiro da Wide', outro: 'Outro' } as const;
export type SupportCategory = keyof typeof SUPPORT_CATEGORIES;
export const SUPPORT_STATUS = { aberto: 'Aberto', andamento: 'Em atendimento', aguardando_cliente: 'Aguardando você', resolvido: 'Resolvido', fechado: 'Fechado' } as const;
export type SupportStatus = keyof typeof SUPPORT_STATUS;

const anexo = z.object({ nome: z.string().min(1).max(160), base64: z.string().min(1).max(7_000_000), tipo: z.string().max(80).nullish() });
export const supportTicketSchema = z.object({
  subject: z.string().trim().min(4, 'Escreva o assunto').max(150),
  description: z.string().trim().min(10, 'Conte um pouco mais (o que aconteceu, em qual tela)').max(8000),
  category: z.enum(Object.keys(SUPPORT_CATEGORIES) as [SupportCategory, ...SupportCategory[]]).default('duvida'),
  urgent: z.boolean().default(false),
  /** Tela em que estava (opcional). */
  screen: z.string().trim().max(300).nullish(),
  attachments: z.array(anexo).max(5).default([]),
});
export type SupportTicketInput = z.infer<typeof supportTicketSchema>;
export const supportReplySchema = z.object({ text: z.string().trim().min(1, 'Escreva a mensagem').max(8000), attachments: z.array(anexo).max(5).default([]) });
export type SupportReplyInput = z.infer<typeof supportReplySchema>;
export const supportCancelSchema = z.object({ reason: z.string().trim().max(500).nullish() });

export interface SupportTicketRow {
  numero: number;
  titulo: string;
  categoria: string;
  prioridade: string;
  status: SupportStatus;
  solicitante: string | null;
  criado_em: string;
  atualizado_em: string;
  mensagens: number;
  ultimo_autor: 'wide' | 'cliente' | 'sistema' | null;
}
export interface SupportTicketDetail {
  numero: number;
  titulo: string;
  categoria: string;
  prioridade: string;
  status: SupportStatus;
  solicitante: string | null;
  criado_em: string;
  atualizado_em: string;
  mensagens: Array<{ autor: 'wide' | 'cliente' | 'sistema'; nome: string | null; texto: string; em: string }>;
  arquivos: Array<{ nome: string; url: string; em: string }>;
}
