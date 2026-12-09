import { z } from 'zod';

/**
 * Integrações do sistema: chaves de API e dados de conexão com serviços de fora.
 * Ficam na tela Configurações → Integrações (criptografadas no banco). O que estiver
 * no .env do servidor continua valendo enquanto o campo da tela estiver vazio.
 */
export interface IntegrationFieldDef {
  key: string;
  label: string;
  /** Segredo: nunca volta para a tela, só "configurado, final ••••1234". */
  secret?: boolean;
  /** O sistema pode gerar o valor sozinho (segredos de entrada de webhook). */
  generate?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
}

export interface IntegrationGroupDef {
  id: string;
  title: string;
  description: string;
  /** Campos que precisam estar preenchidos para a integração funcionar. */
  required: string[];
  fields: IntegrationFieldDef[];
}

export const INTEGRATION_GROUPS: IntegrationGroupDef[] = [
  {
    id: 'ia',
    title: 'Inteligência artificial',
    description: 'Assistente, atendimento do WhatsApp com IA, leitura de notas e imagens (Claude). Áudio e voz são opcionais.',
    required: ['ANTHROPIC_API_KEY'],
    fields: [
      { key: 'ANTHROPIC_API_KEY', label: 'Chave da API do Claude (Anthropic)', secret: true, placeholder: 'sk-ant-...', help: 'Gerada em console.anthropic.com → API Keys.' },
      { key: 'IA_MODELO', label: 'Modelo do Claude (opcional)', placeholder: 'claude-sonnet-5-5' },
      { key: 'OPENAI_API_KEY', label: 'Chave da OpenAI (opcional: transcrever os áudios do WhatsApp e do Assistente)', secret: true, placeholder: 'sk-...' },
      { key: 'ELEVENLABS_API_KEY', label: 'Chave da ElevenLabs (opcional: voz natural)', secret: true },
    ],
  },
  {
    id: 'whatsapp',
    title: 'WhatsApp',
    description: 'Número de atendimento, avisos para clientes, disparos e o atendimento com IA.',
    required: ['WHATSAPP_PROVIDER'],
    fields: [
      {
        key: 'WHATSAPP_PROVIDER',
        label: 'Provedor',
        options: [
          { value: 'evolution', label: 'Evolution API (QR Code ou código, servidor próprio)' },
          { value: 'zapi', label: 'Z-API (número conectado por QR Code)' },
          { value: 'meta', label: 'API oficial da Meta' },
        ],
      },
      { key: 'EVOLUTION_URL', label: 'Evolution: endereço do servidor (opcional)', placeholder: 'vazio = servidor da própria VPS', help: 'Só preencha se for usar um servidor Evolution de fora (https://...).' },
      { key: 'EVOLUTION_API_KEY', label: 'Evolution: chave global do servidor de fora (opcional)', secret: true, help: 'Com ela o sistema cria a instância e mostra o QR Code. No servidor da VPS já vem configurada.' },
      { key: 'EVOLUTION_INSTANCE', label: 'Evolution: nome da instância (opcional)', placeholder: 'mercearia' },
      { key: 'EVOLUTION_INSTANCE_TOKEN', label: 'Evolution: token de uma instância que já está conectada (sem QR)', secret: true, help: 'Use para ligar um número que já está conectado em outro servidor Evolution: endereço + nome da instância + token.' },
      { key: 'ZAPI_INSTANCE_ID', label: 'Z-API: ID da instância' },
      { key: 'ZAPI_TOKEN', label: 'Z-API: token da instância', secret: true },
      { key: 'ZAPI_CLIENT_TOKEN', label: 'Z-API: token de segurança da conta', secret: true },
      { key: 'META_WA_PHONE_ID', label: 'Meta: ID do número de telefone' },
      { key: 'META_WA_TOKEN', label: 'Meta: token de acesso permanente', secret: true },
      { key: 'META_WA_APP_SECRET', label: 'Meta: chave secreta do app', secret: true },
      { key: 'META_WA_VERIFY_TOKEN', label: 'Meta: token de verificação do webhook', secret: true, generate: true },
      { key: 'WHATSAPP_INBOUND_SECRET', label: 'Segredo do endereço de entrada (Z-API)', secret: true, generate: true, help: 'Vai no fim do endereço que se cola na Z-API para receber as mensagens.' },
    ],
  },
  {
    id: 'mercadopago',
    title: 'Mercado Pago',
    description: 'Pagamento pelo app, cardápio e loja online (Pix e cartão).',
    required: ['MP_ACCESS_TOKEN'],
    fields: [
      { key: 'MP_ACCESS_TOKEN', label: 'Access token de produção', secret: true, placeholder: 'APP_USR-...', help: 'Mercado Pago → Seu negócio → Configurações → Credenciais.' },
      { key: 'MP_WEBHOOK_SECRET', label: 'Assinatura secreta dos avisos (webhook)', secret: true },
      { key: 'MP_PAYER_EMAIL', label: 'E-mail padrão do pagador (quando a cliente não tem e-mail)', placeholder: 'pagamentos@loja.com.br' },
    ],
  },
  {
    id: 'email',
    title: 'E-mail de envio',
    description: 'Relatórios e avisos que o sistema manda por e-mail.',
    required: ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'],
    fields: [
      { key: 'SMTP_HOST', label: 'Servidor SMTP', placeholder: 'smtp.gmail.com' },
      { key: 'SMTP_PORT', label: 'Porta', placeholder: '587' },
      { key: 'SMTP_USER', label: 'Usuário (e-mail)', placeholder: 'loja@gmail.com' },
      { key: 'SMTP_PASS', label: 'Senha de app', secret: true, help: 'No Gmail, use uma "senha de app", não a senha da conta.' },
      { key: 'SMTP_FROM', label: 'Remetente (opcional)', placeholder: 'Mercearia Saudável <loja@gmail.com>' },
    ],
  },
  {
    id: 'ifood',
    title: 'iFood',
    description: 'Pedidos do iFood entram sozinhos na tela de preparo e viram venda.',
    required: ['IFOOD_CLIENT_ID', 'IFOOD_CLIENT_SECRET', 'IFOOD_MERCHANT_ID'],
    fields: [
      { key: 'IFOOD_CLIENT_ID', label: 'Client ID' },
      { key: 'IFOOD_CLIENT_SECRET', label: 'Client secret', secret: true },
      { key: 'IFOOD_MERCHANT_ID', label: 'ID da loja no iFood (merchant)' },
    ],
  },
  {
    id: 'cameras',
    title: 'Câmeras (contagem de entrada)',
    description: 'A câmera ou o gravador manda a contagem de quem entra para medir a conversão.',
    required: ['TRAFFIC_SECRET'],
    fields: [{ key: 'TRAFFIC_SECRET', label: 'Segredo do endereço da câmera', secret: true, generate: true }],
  },
];

export const INTEGRATION_KEYS = INTEGRATION_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
export const INTEGRATION_SECRET_KEYS = INTEGRATION_GROUPS.flatMap((g) => g.fields.filter((f) => f.secret).map((f) => f.key));

export type IntegrationSource = 'tela' | 'env' | null;

export interface IntegrationFieldStatus {
  key: string;
  set: boolean;
  source: IntegrationSource;
  /** Valor de campo comum (não segredo). */
  value: string | null;
  /** Segredo: só o final, para conferir qual chave está gravada. */
  hint: string | null;
}

export interface IntegrationGroupStatus {
  id: string;
  ready: boolean;
  fields: IntegrationFieldStatus[];
  /** Endereços para colar no painel do serviço (webhooks). */
  links: { label: string; url: string }[];
}

export interface IntegrationsReport {
  canEdit: boolean;
  /** Motivo de não poder editar (ex.: servidor de outra empresa). */
  readOnlyReason: string | null;
  groups: IntegrationGroupStatus[];
}

/** Valor novo: texto grava, null apaga o da tela (volta a valer o .env, se houver). */
export const integrationsSaveSchema = z.object({
  values: z
    .record(z.string(), z.string().trim().max(4000).nullable())
    .refine((v) => Object.keys(v).every((k) => INTEGRATION_KEYS.includes(k)), 'Campo de integração desconhecido.'),
});
export type IntegrationsSaveInput = z.infer<typeof integrationsSaveSchema>;

export const integrationGenerateSchema = z.object({
  key: z.string().refine((k) => INTEGRATION_GROUPS.some((g) => g.fields.some((f) => f.key === k && f.generate)), 'Este campo não pode ser gerado.'),
});
