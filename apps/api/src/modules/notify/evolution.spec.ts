import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setIntegrationValues } from '../../common/config/integrations';
import { evoConectar, evoLer, evoSegredo, evoSituacao, evoWebhook, evolutionProvider, evoConfig } from './evolution';

type Chamada = { url: string; method: string; body: any; apikey: string };
let chamadas: Chamada[] = [];
let estado = 'close';
let existe = false;

beforeEach(() => {
  chamadas = [];
  estado = 'close';
  existe = false;
  process.env.JWT_SECRET = 'segredo-teste';
  process.env.PUBLIC_URL = 'https://mercearia.exemplo.com';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c: Chamada = { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : null, apikey: (init.headers as Record<string, string>).apikey };
    chamadas.push(c);
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (url.includes('/instance/connectionState/')) return existe ? json(200, { instance: { state: estado } }) : json(404, { response: { message: ['not found'] } });
    if (url.endsWith('/instance/create')) { existe = true; return json(201, { qrcode: { base64: 'data:image/png;base64,QR' } }); }
    if (url.includes('/webhook/set/')) return json(200, {});
    if (url.includes('/instance/connect/')) return json(200, url.includes('number=') ? { pairingCode: 'ABCD1234' } : { base64: 'data:image/png;base64,QR2' });
    if (url.includes('/instance/fetchInstances')) return json(200, [{ ownerJid: '558499990000@s.whatsapp.net', profileName: 'Mercearia' }]);
    if (url.includes('/message/sendText/')) return json(201, { key: { id: 'MSG1' } });
    return json(404, {});
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  setIntegrationValues(new Map());
  delete process.env.EVOLUTION_URL;
  delete process.env.EVOLUTION_API_KEY;
  delete process.env.EVOLUTION_WEBHOOK_URL;
});

const servidorDaVps = () => {
  process.env.EVOLUTION_URL = 'http://mercearia-whatsapp:8080';
  process.env.EVOLUTION_API_KEY = 'chave-global';
  process.env.EVOLUTION_WEBHOOK_URL = 'http://mercearia-app:3000';
};

describe('Evolution API', () => {
  it('servidor da VPS: cria a instância com o webhook interno e mostra o QR', async () => {
    servidorDaVps();
    const r = await evoConectar('loja');
    const criar = chamadas.find((c) => c.url.endsWith('/instance/create'))!;
    expect(criar.apikey).toBe('chave-global');
    expect(criar.body.instanceName).toBe('mercearia');
    expect(criar.body.webhook.url).toBe(`http://mercearia-app:3000/v1/whatsapp/evolution/loja/${evoSegredo('mercearia')}`);
    expect(r.qrcode).toBe('data:image/png;base64,QR2');
    expect(r.codigo).toBeNull();
  });

  it('sem QR: com o telefone devolve o código de pareamento', async () => {
    servidorDaVps();
    existe = true;
    const r = await evoConectar('loja', '(84) 99999-0000');
    expect(chamadas.some((c) => c.url.includes('/webhook/set/mercearia'))).toBe(true);
    expect(chamadas.find((c) => c.url.includes('/instance/connect/'))!.url).toContain('number=84999990000');
    expect(r.codigo).toBe('ABCD1234');
    expect(r.qrcode).toBeNull();
  });

  it('instância de fora ligada pelo token: usa o token, não cria e entrega pelo endereço público', async () => {
    setIntegrationValues(new Map([['EVOLUTION_URL', 'https://evo.exemplo.com'], ['EVOLUTION_INSTANCE', 'loja-zap'], ['EVOLUTION_INSTANCE_TOKEN', 'token-da-instancia']]));
    existe = true;
    estado = 'open';
    const r = await evoConectar('loja');
    expect(r.estado).toBe('open');
    const hook = chamadas.find((c) => c.url.includes('/webhook/set/'))!;
    expect(hook.apikey).toBe('token-da-instancia');
    expect(hook.body.webhook.url).toBe(`https://mercearia.exemplo.com/v1/whatsapp/evolution/loja/${evoSegredo('loja-zap')}`);
    expect(chamadas.some((c) => c.url.endsWith('/instance/create'))).toBe(false);
    const s = await evoSituacao();
    expect([s.estado, s.numero, s.perfil, s.porToken]).toEqual(['open', '558499990000', 'Mercearia', true]);
  });

  it('instância de fora que não existe: erro claro, sem criar', async () => {
    setIntegrationValues(new Map([['EVOLUTION_URL', 'https://evo.exemplo.com'], ['EVOLUTION_INSTANCE_TOKEN', 'tok']]));
    await expect(evoConectar('loja')).rejects.toThrow(/não existe/);
  });

  it('envia texto e lê as mensagens recebidas (inclusive contas @lid e mídia)', async () => {
    servidorDaVps();
    const p = evolutionProvider(evoConfig()!);
    expect(await p.sendText('5584999990000', 'Oi')).toEqual({ ok: true, externalId: 'MSG1' });
    const lidas = evoLer({
      event: 'messages.upsert',
      data: [
        { key: { id: 'A', remoteJid: '558488887777@s.whatsapp.net', fromMe: false }, pushName: 'Ana', message: { conversation: 'Tem whey?' } },
        { key: { id: 'B', remoteJid: '123@lid', remoteJidAlt: '558477776666@s.whatsapp.net' }, message: { imageMessage: { caption: 'esse' } } },
        { key: { id: 'C', remoteJid: '120363@g.us' }, message: { conversation: 'grupo' } },
        { key: { id: 'D', remoteJid: '558488887777@s.whatsapp.net', fromMe: true }, message: { extendedTextMessage: { text: 'Temos sim' } } },
      ],
    });
    expect(lidas.map(({ bruto: _b, citada: _c, ...r }) => r)).toEqual([
      { externalId: 'A', phone: '558488887777', name: 'Ana', text: 'Tem whey?', media: null, fromMe: false },
      { externalId: 'B', phone: '558477776666', name: null, text: 'esse', media: 'imagem', fromMe: false },
      { externalId: 'D', phone: '558488887777', name: null, text: 'Temos sim', media: null, fromMe: true },
    ]);
    expect(lidas[1]!.bruto).toBeTruthy();
    const [ad] = evoLer({ event: 'messages.upsert', data: { key: { id: 'Z', remoteJid: '558491112222@s.whatsapp.net' }, message: { extendedTextMessage: { text: 'Posso ter mais informações sobre isto?', contextInfo: { stanzaId: 'Q1', externalAdReply: { title: 'Best Whey 900g', body: 'De 339,90 por 237,93' } } } } } });
    expect(ad!.citada).toBe('Q1');
    expect(ad!.text).toContain('[Veio do anúncio: Best Whey 900g — De 339,90 por 237,93]');
    expect(evoLer({ event: 'connection.update', data: {} })).toEqual([]);
  });

  it('endereço de entrada só com segredo derivado', () => {
    servidorDaVps();
    expect(evoWebhook('loja', 'mercearia')).toMatch(/^http:\/\/mercearia-app:3000\/v1\/whatsapp\/evolution\/loja\/[\w-]{32}$/);
    expect(evoSegredo('a')).not.toBe(evoSegredo('b'));
  });
});
