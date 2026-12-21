import { createHmac } from 'node:crypto';
import { cfg, cfgSource } from '../../common/config/integrations';
import type { Inbound, SendResult, WaProvider } from './whatsapp.provider';

/**
 * WhatsApp pela Evolution API (número conectado por QR Code ou por código de pareamento), no modelo da Aritana.
 *
 * Três jeitos de ligar (Configurações → Integrações → WhatsApp → Evolution API):
 *  1. Servidor da própria VPS (padrão): o contêiner `mercearia-whatsapp`; o sistema cria a instância e mostra o QR.
 *  2. Servidor Evolution de fora, com a chave global dele: o sistema cria a instância lá e mostra o QR.
 *  3. Instância que já existe e já está conectada (sem QR): endereço + nome da instância + token dela.
 *
 *   EVOLUTION_URL             endereço do servidor (na VPS: http://mercearia-whatsapp:8080)
 *   EVOLUTION_API_KEY         chave global do servidor (cria instância)
 *   EVOLUTION_INSTANCE        nome da instância (padrão: mercearia)
 *   EVOLUTION_INSTANCE_TOKEN  token de uma instância que já existe (modo 3)
 *   EVOLUTION_WEBHOOK_URL     como o servidor da VPS chega no sistema (http://mercearia-app:3000)
 */
export interface EvoConfig {
  url: string;
  chave: string;
  instancia: string;
  /** Instância de fora ligada pelo token: o sistema não cria nem apaga. */
  porToken: boolean;
}

export const EVOLUTION_EVENTOS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

export function evoConfig(): EvoConfig | null {
  const url = cfg('EVOLUTION_URL')?.replace(/\/+$/, '');
  const token = cfg('EVOLUTION_INSTANCE_TOKEN');
  const chave = token || cfg('EVOLUTION_API_KEY');
  if (!url || !chave) return null;
  return { url, chave, instancia: cfg('EVOLUTION_INSTANCE') || 'mercearia', porToken: !!token };
}

/** Segredo da URL de entrada: derivado do JWT_SECRET e do nome da instância (nada para configurar). */
export function evoSegredo(instancia: string): string {
  return createHmac('sha256', process.env.JWT_SECRET ?? 'mercearia').update(`evolution:${instancia}`).digest('base64url').slice(0, 32);
}

/** Onde o servidor Evolution entrega as mensagens: pela rede interna (servidor da VPS) ou pela internet. */
export function evoWebhook(slug: string, instancia: string): string | null {
  const interno = process.env.EVOLUTION_WEBHOOK_URL?.trim();
  const servidorDaVps = cfgSource('EVOLUTION_URL') === 'env' || (!!process.env.EVOLUTION_URL && cfg('EVOLUTION_URL') === process.env.EVOLUTION_URL.trim());
  const base = (servidorDaVps && interno ? interno : cfg('PUBLIC_URL') ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return null;
  return `${base}/v1/whatsapp/evolution/${slug}/${evoSegredo(instancia)}`;
}

export class ErroEvolution extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export async function evoChamar<T = Record<string, any>>(c: EvoConfig, caminho: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${c.url}/${caminho}`, { ...init, headers: { 'content-type': 'application/json', apikey: c.chave }, redirect: 'manual', signal: AbortSignal.timeout(25_000) });
  } catch (e) {
    throw new ErroEvolution(`O servidor de WhatsApp (Evolution) não respondeu: ${(e as Error).message}. Se acabou de atualizar, espere um minuto.`);
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (res.status === 401 || res.status === 403) throw new ErroEvolution('O servidor Evolution recusou a chave. Confira a chave/token em Configurações → Integrações.', res.status);
  if (!res.ok) {
    const r = j.response?.message ?? j.message ?? j.error;
    const msg = Array.isArray(r) ? r.map((x) => (typeof x === 'string' ? x : x?.exists === false ? `o número ${x.number ?? ''} não tem WhatsApp` : JSON.stringify(x))).join('; ') : r;
    throw new ErroEvolution(`Evolution: ${msg ?? `respondeu ${res.status}`}`, res.status);
  }
  return j as T;
}

/** "5584999990000@s.whatsapp.net" → "5584999990000" (contas novas chegam com @lid e o número vem no campo alternativo). */
const numeroDoJid = (jid?: string | null) => (jid && /@s\.whatsapp\.net$/.test(jid) ? jid.split('@')[0]!.split(':')[0]!.replace(/\D/g, '') : '');

export function evoLer(body: unknown): Inbound[] {
  const b = (body ?? {}) as Record<string, any>;
  const evento = String(b.event ?? '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.upsert') return [];
  const lista: Record<string, any>[] = Array.isArray(b.data) ? b.data : b.data ? [b.data] : [];
  const out: Inbound[] = [];
  for (const d of lista) {
    const k = d.key ?? {};
    const jid: string = k.remoteJid ?? '';
    if (/@g\.us$|@broadcast$|@newsletter$/.test(jid)) continue;
    const phone = numeroDoJid(jid) || numeroDoJid(k.remoteJidAlt) || numeroDoJid(k.senderPn) || numeroDoJid(d.senderPn);
    if (!phone) continue;
    const msg = d.message ?? {};
    if (msg.reactionMessage || msg.protocolMessage) continue;
    const doc = msg.documentMessage ?? msg.documentWithCaptionMessage?.message?.documentMessage;
    const media = msg.imageMessage ? 'imagem' : msg.stickerMessage ? 'figurinha' : msg.audioMessage ? 'audio' : msg.videoMessage ? 'video' : doc ? 'documento' : msg.locationMessage ? 'localizacao' : msg.contactMessage || msg.contactsArrayMessage ? 'contato' : null;
    let text = String(
      msg.conversation ?? msg.extendedTextMessage?.text ?? msg.imageMessage?.caption ?? msg.videoMessage?.caption ?? doc?.caption ?? doc?.fileName ??
        msg.buttonsResponseMessage?.selectedDisplayText ?? msg.listResponseMessage?.title ?? '',
    ).trim();
    // Quem respondeu citando uma mensagem, e quem chegou por anúncio (Clique para WhatsApp).
    const ctx = (d.contextInfo ?? (Object.values(msg).find((v: any) => v && typeof v === 'object' && v.contextInfo) as any)?.contextInfo ?? {}) as Record<string, any>;
    const citada = ctx.stanzaId ? String(ctx.stanzaId) : null;
    const ad = ctx.externalAdReply as Record<string, any> | undefined;
    const anuncio = ad && (ad.title || ad.body) ? `[Veio do anúncio: ${[ad.title, ad.body].filter(Boolean).map((x) => String(x).trim()).join(' — ').slice(0, 400)}]` : '';
    if (anuncio) text = text ? `${text}\n\n${anuncio}` : anuncio;
    if (!text && !media) continue;
    out.push({ externalId: k.id ? String(k.id) : null, phone, name: d.pushName ? String(d.pushName).slice(0, 80) : null, text, media, fromMe: !!k.fromMe, citada, ...(media ? { bruto: { key: k, message: msg } } : {}) });
  }
  return out;
}

/** Baixa a mídia de uma mensagem recebida (áudio, foto…) pela Evolution. */
export async function evoBaixarMidia(c: EvoConfig, externalId: string, bruto?: unknown): Promise<{ conteudo: Buffer; mimetype: string } | null> {
  const r = await evoChamar<{ base64?: string; mimetype?: string }>(c, `chat/getBase64FromMediaMessage/${encodeURIComponent(c.instancia)}`, {
    method: 'POST',
    body: JSON.stringify({ message: bruto ?? { key: { id: externalId } }, convertToMp4: false }),
  });
  if (!r.base64) return null;
  return { conteudo: Buffer.from(r.base64, 'base64'), mimetype: r.mimetype ?? 'audio/ogg' };
}

export function evolutionProvider(c: EvoConfig): WaProvider {
  const i = encodeURIComponent(c.instancia);
  return {
    kind: 'evolution',
    inbound: true,
    janela24h: false,
    async sendText(phone: string, text: string): Promise<SendResult> {
      try {
        const r = await evoChamar<{ key?: { id?: string } }>(c, `message/sendText/${i}`, { method: 'POST', body: JSON.stringify({ number: phone.replace(/\D/g, ''), text }) });
        return { ok: true, externalId: r.key?.id ?? null };
      } catch (e) {
        const st = (e as ErroEvolution).status;
        return { ok: false, reason: (e as Error).message.slice(0, 200), retry: !st || st >= 500 || st === 429 };
      }
    },
    async sendMedia(phone, media, caption): Promise<SendResult> {
      const number = phone.replace(/\D/g, '');
      const b64 = media.data.toString('base64');
      try {
        const r =
          media.kind === 'audio'
            ? await evoChamar<{ key?: { id?: string } }>(c, `message/sendWhatsAppAudio/${i}`, { method: 'POST', body: JSON.stringify({ number, audio: b64 }) })
            : await evoChamar<{ key?: { id?: string } }>(c, `message/sendMedia/${i}`, {
                method: 'POST',
                body: JSON.stringify({ number, mediatype: media.kind === 'imagem' ? 'image' : media.kind === 'video' ? 'video' : 'document', mimetype: media.mime, caption, media: b64, fileName: media.name }),
              });
        return { ok: true, externalId: r.key?.id ?? null };
      } catch (e) {
        const st = (e as ErroEvolution).status;
        return { ok: false, reason: (e as Error).message.slice(0, 200), retry: !st || st >= 500 || st === 429 };
      }
    },
    parse: (body) => ({ messages: evoLer(body), statuses: [] }),
  };
}

export interface EvoSituacao {
  configurado: boolean;
  porToken: boolean;
  instancia: string | null;
  /** open | connecting | close */
  estado: string;
  numero: string | null;
  perfil: string | null;
  erro: string | null;
}

export async function evoSituacao(): Promise<EvoSituacao> {
  const c = evoConfig();
  if (!c) return { configurado: false, porToken: false, instancia: null, estado: 'close', numero: null, perfil: null, erro: null };
  const base = { configurado: true, porToken: c.porToken, instancia: c.instancia, numero: null, perfil: null };
  try {
    const st = await evoChamar<{ instance?: { state?: string } }>(c, `instance/connectionState/${encodeURIComponent(c.instancia)}`);
    const estado = st.instance?.state ?? 'close';
    if (estado !== 'open') return { ...base, estado, erro: null };
    const lista = await evoChamar<Record<string, any>[]>(c, `instance/fetchInstances?instanceName=${encodeURIComponent(c.instancia)}`).catch(() => []);
    const inst = Array.isArray(lista) ? lista[0] : null;
    return { ...base, estado, numero: numeroDoJid(inst?.ownerJid) || String(inst?.number ?? '').replace(/\D/g, '') || null, perfil: inst?.profileName ?? null, erro: null };
  } catch (e) {
    if ((e as ErroEvolution).status === 404) return { ...base, estado: 'close', erro: c.porToken ? `A instância "${c.instancia}" não existe nesse servidor. Confira o nome.` : null };
    return { ...base, estado: 'close', erro: (e as Error).message };
  }
}

/**
 * Conecta: garante a instância (criando, se o sistema tem a chave global), aponta o webhook para o sistema e
 * devolve o QR Code ou, com `telefone`, o código de pareamento (digitar no celular, sem ler QR).
 */
export async function evoConectar(slug: string, telefone?: string | null): Promise<{ estado: string; qrcode: string | null; codigo: string | null }> {
  const c = evoConfig();
  if (!c) throw new ErroEvolution('Configure a Evolution API em Configurações → Integrações → WhatsApp.');
  const i = encodeURIComponent(c.instancia);
  const webhook = evoWebhook(slug, c.instancia);
  if (!webhook) throw new ErroEvolution('Falta o endereço público do sistema (PUBLIC_URL) para o WhatsApp entregar as mensagens.');
  let existe = true;
  try {
    await evoChamar(c, `instance/connectionState/${i}`);
  } catch (e) {
    if ((e as ErroEvolution).status !== 404) throw e;
    existe = false;
  }
  if (!existe) {
    if (c.porToken) throw new ErroEvolution(`A instância "${c.instancia}" não existe nesse servidor Evolution. Confira o nome.`);
    await evoChamar(c, 'instance/create', {
      method: 'POST',
      body: JSON.stringify({ instanceName: c.instancia, integration: 'WHATSAPP-BAILEYS', qrcode: true, groupsIgnore: true, rejectCall: false, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false, webhook: { url: webhook, byEvents: false, base64: false, events: EVOLUTION_EVENTOS } }),
    });
  } else {
    await evoChamar(c, `webhook/set/${i}`, { method: 'POST', body: JSON.stringify({ webhook: { enabled: true, url: webhook, byEvents: false, base64: false, events: EVOLUTION_EVENTOS } }) });
  }
  const st = await evoChamar<{ instance?: { state?: string } }>(c, `instance/connectionState/${i}`).catch(() => ({ instance: { state: 'close' } }));
  if (st.instance?.state === 'open') return { estado: 'open', qrcode: null, codigo: null };
  const numero = telefone?.replace(/\D/g, '') || '';
  const r = await evoChamar<{ base64?: string; pairingCode?: string; code?: string }>(c, `instance/connect/${i}${numero ? `?number=${numero}` : ''}`);
  return { estado: st.instance?.state ?? 'connecting', qrcode: numero ? null : (r.base64 ?? null), codigo: numero ? (r.pairingCode ?? null) : null };
}

export async function evoDesconectar() {
  const c = evoConfig();
  if (!c) return;
  await evoChamar(c, `instance/logout/${encodeURIComponent(c.instancia)}`, { method: 'DELETE' });
}

/** Reconecta do zero: apaga a sessão no servidor e cria de novo (só com a chave global). */
export async function evoRecriar(slug: string) {
  const c = evoConfig();
  if (!c) throw new ErroEvolution('Configure a Evolution API em Configurações → Integrações → WhatsApp.');
  if (c.porToken) throw new ErroEvolution('Instância ligada pelo token: reconecte pelo painel do servidor Evolution dela.');
  const i = encodeURIComponent(c.instancia);
  await evoChamar(c, `instance/logout/${i}`, { method: 'DELETE' }).catch(() => undefined);
  await evoChamar(c, `instance/delete/${i}`, { method: 'DELETE' }).catch(() => undefined);
  return evoConectar(slug);
}
