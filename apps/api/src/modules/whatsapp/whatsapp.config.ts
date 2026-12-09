import { z } from 'zod';

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora no formato 08:00');

/** Especialista: a recepção da IA encaminha a conversa para ele pelo assunto ("quando"). */
export const especialistaSchema = z.object({
  id: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/, 'Chave: letras minúsculas, números, _ ou -'),
  nome: z.string().trim().min(2, 'Dê um nome ao especialista').max(60),
  /** Quando a recepção deve encaminhar para ele. */
  quando: z.string().trim().min(5, 'Diga quando ele atende').max(600),
  instrucoes: z.string().max(6000).default(''),
  conhecimento: z.string().max(20000).default(''),
  ativo: z.boolean().default(true),
});
export type Especialista = z.infer<typeof especialistaSchema>;

/** Lição da equipe: "quando acontecer isto, faça aquilo". Entra nas instruções da IA. */
export const licaoSchema = z.object({ quando: z.string().trim().min(3).max(300), fazer: z.string().trim().min(3).max(600) });
export type Licao = z.infer<typeof licaoSchema>;

/** O que a IA pode usar no atendimento. Desligada, a ferramenta some para ela. */
export const ferramentasIaSchema = z.object({
  catalogo: z.boolean().default(true),
  carrinho: z.boolean().default(true),
  loja: z.boolean().default(true),
  conta: z.boolean().default(true),
  pedidos: z.boolean().default(true),
  /** Move o card da conversa no funil de atendimento. */
  funil: z.boolean().default(true),
  /** Deixa tarefa no card com o resumo e o próximo passo. */
  tarefas: z.boolean().default(true),
});
export type FerramentasIa = z.infer<typeof ferramentasIaSchema>;

/** Quando a IA não sabe: pergunta para esta pessoa pelo WhatsApp da marca e volta ao cliente com a resposta. */
export const consultorSchema = z.object({
  ativo: z.boolean().default(false),
  nome: z.string().trim().max(60).default(''),
  telefone: z
    .string()
    .trim()
    .max(30)
    .default('')
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => !v || /^\d{10,13}$/.test(v), 'Celular com DDD, ex.: (84) 99999-9999'),
});
export type Consultor = z.infer<typeof consultorSchema>;

/** Horário em que a equipe atende (0 = domingo). */
export const horarioEquipeSchema = z.object({
  ativo: z.boolean().default(false),
  dias: z.array(z.number().int().min(0).max(6)).max(7).default([1, 2, 3, 4, 5, 6]),
  inicio: hora.default('08:00'),
  fim: hora.default('19:00'),
  /** Aviso automático fora do horário quando a IA não está atendendo (uma vez por noite/fim de semana). */
  avisoFora: z.boolean().default(false),
  mensagemFora: z.string().trim().max(600).default('Oi! Nosso atendimento é de segunda a sábado, das 8h às 19h. Assim que a equipe voltar, a gente te responde por aqui. 💚'),
});
export type HorarioEquipe = z.infer<typeof horarioEquipeSchema>;

/** Agente de IA do atendimento no WhatsApp (guardado por empresa). */
export const waConfigSchema = z
  .object({
    ligado: z.boolean().default(false),
    nome: z.string().trim().min(2, 'Dê um nome ao agente').max(40).default('Sol'),
    /** Personalidade, tom e regras da loja. */
    instrucoes: z.string().max(6000).default(''),
    /** Base de conhecimento: horários, políticas, perguntas frequentes. A IA responde com o que está aqui. */
    conhecimento: z.string().max(30000).default(''),
    /** Respostas seguidas da IA sem a equipe entrar; depois disso ela chama a equipe. */
    maxRespostas: z.number().int().min(1).max(40).default(10),
    /** Trocas de especialista numa conversa; passou disso, vai para a equipe. */
    maxTransferencias: z.number().int().min(0).max(10).default(2),
    /** Tempo de espera antes de responder (sorteado entre o mínimo e o máximo, contado da última mensagem). */
    esperaMinS: z.number().int().min(1).max(120).default(6),
    esperaMaxS: z.number().int().min(1).max(180).default(12),
    /** Quando alguém da equipe responde, a IA para de responder naquela conversa. */
    pausarQuandoEquipeResponde: z.boolean().default(true),
    /** Modo reserva: no horário da equipe, a IA só entra se a cliente ficar X minutos sem resposta. */
    reserva: z.boolean().default(false),
    reservaMin: z.number().int().min(1).max(240).default(5),
    horario: horarioEquipeSchema.default({}),
    ferramentas: ferramentasIaSchema.default({}),
    /** Guarda um resumo do que a cliente já conversou, para a IA não perguntar tudo de novo. */
    memoriaClientes: z.boolean().default(true),
    /** Respostas em mais de um balão (como gente digitando). */
    baloes: z.boolean().default(true),
    consultor: consultorSchema.default({}),
    especialistas: z.array(especialistaSchema).max(12).default([]),
    licoes: z.array(licaoSchema).max(60).default([]),
    /** Números ignorados (pessoais, por exemplo): as mensagens deles não entram no atendimento. */
    ignorados: z.array(z.string().regex(/^\d{8,15}$/)).max(1000).default([]),
  })
  .refine((c) => !c.consultor.ativo || (c.consultor.telefone && c.consultor.nome), { path: ['consultor'], message: 'Para perguntar à equipe, preencha o nome e o celular' })
  .refine((c) => c.esperaMaxS >= c.esperaMinS, { path: ['esperaMaxS'], message: 'O máximo precisa ser maior ou igual ao mínimo' })
  .refine((c) => new Set(c.especialistas.map((e) => e.id)).size === c.especialistas.length, { path: ['especialistas'], message: 'Dois especialistas com a mesma chave' });
export type WaConfig = z.infer<typeof waConfigSchema>;
export const WA_PADRAO: WaConfig = waConfigSchema.parse({});

/** Especialistas sugeridos para o varejo (a equipe edita, desliga ou cria outros). */
export const ESPECIALISTAS_SUGERIDOS: Especialista[] = [
  {
    id: 'produtos',
    nome: 'Produtos e compras',
    quando: 'Quem quer comprar ou saber de produto: preço, preço de membro, ofertas, disponibilidade, sabores, marcas (Pacco, suplementos, naturais, sem glúten), indicação de produto e montar pedido.',
    instrucoes: [
      'Ajude a cliente a achar o produto certo: pergunte o objetivo (treino, emagrecer, lanche, presente), preferências e restrições (sem glúten, sem lactose, vegano), uma pergunta por vez.',
      'Preço e disponibilidade sempre pelo catálogo. Ofereça no máximo 3 opções, com o preço de membro quando for menor.',
      'Quando ela decidir, monte o carrinho e mande o link. Lembre que ser membro é grátis.',
    ].join('\n'),
    conhecimento: '',
    ativo: true,
  },
  {
    id: 'pedidos',
    nome: 'Pedidos e entregas',
    quando: 'Quem fala de um pedido já feito, entrega, retirada, prazo, bairro atendido, taxa de entrega, atraso ou pagamento de pedido.',
    instrucoes: 'Consulte os pedidos da cliente antes de responder. Bairros, taxas e prazos só com as informações da loja. Atraso fora do prazo, pedido errado ou faltando item, cobrança errada ou pedido de reembolso: chame a equipe com o resumo.',
    conhecimento: '',
    ativo: true,
  },
  {
    id: 'cardapio',
    nome: 'Shakes e sorvetes',
    quando: 'Quem pergunta do cardápio feito na loja: shakes, sorvetes, açaí, combinações, calorias, ingredientes e encomendas.',
    instrucoes: 'Apresente as opções do cardápio com o que estiver no catálogo e no conhecimento. Encomenda para festa ou quantidade grande: colete data, quantidade e sabores e chame a equipe.',
    conhecimento: '',
    ativo: true,
  },
  {
    id: 'parceiros',
    nome: 'Parceiros e profissionais',
    quando: 'Nutricionista, personal, médico, academia, influenciador ou outro profissional que quer ser parceiro, indicar clientes, receber comissão ou ver o código dele.',
    instrucoes: 'Trate como parceiro da loja. Descubra, uma pergunta por vez: nome, profissão, cidade e Instagram. Explique que o parceiro tem um código: a cliente ganha desconto e ele ganha comissão. Depois chame a equipe com o resumo para fechar a parceria. Não prometa percentual.',
    conhecimento: '',
    ativo: true,
  },
];
