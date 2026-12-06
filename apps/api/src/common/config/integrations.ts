import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Configuração das integrações em memória.
 * Ordem: o que foi gravado em Configurações → Integrações; se o campo está vazio lá, vale o .env do servidor.
 * Quem monta um cliente a partir dessas chaves (WhatsApp, Mercado Pago, iFood, e-mail) se registra em
 * `onIntegrationsChange` para se refazer quando alguém salva a tela, sem reiniciar o servidor.
 */
const cache = new Map<string, string>();
const listeners = new Set<() => void>();

export function cfg(key: string): string | undefined {
  const tela = cache.get(key);
  if (tela) return tela;
  return process.env[key]?.trim() || undefined;
}

export function cfgSource(key: string): 'tela' | 'env' | null {
  if (cache.get(key)) return 'tela';
  return process.env[key]?.trim() ? 'env' : null;
}

export function onIntegrationsChange(fn: () => void): void {
  listeners.add(fn);
}

export function setIntegrationValues(values: Map<string, string>): void {
  cache.clear();
  for (const [k, v] of values) if (v) cache.set(k, v);
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* cada integração registra o próprio erro */
    }
  }
}

/* Criptografia dos segredos no banco: AES-256-GCM, chave derivada de SECRETS_KEY (ou JWT_SECRET). */
function chave(): Buffer {
  const base = process.env.SECRETS_KEY?.trim() || process.env.JWT_SECRET?.trim();
  if (!base) throw new Error('Defina SECRETS_KEY (ou JWT_SECRET) no .env para gravar integrações.');
  return createHash('sha256').update(`mercearia-integracoes:${base}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, data] = stored.split(':');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('formato inválido');
  const d = createDecipheriv('aes-256-gcm', chave(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

/** Final da chave para a pessoa conferir qual está gravada (nunca a chave inteira). */
export function secretHint(v: string): string {
  return v.length <= 8 ? '••••' : `••••${v.slice(-4)}`;
}
