import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { cfg as integ } from '../../common/config/integrations';
import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@mercearia/contracts';
import { Ctx, Public, RequiresPermission } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { WhatsappSender } from '../notify/whatsapp.sender';
import { metaSignatureOk } from '../notify/whatsapp.provider';
import { ErroEvolution, evoConfig, evoConectar, evoDesconectar, evoLer, evoRecriar, evoSegredo, evoSituacao } from '../notify/evolution';
import { ESPECIALISTAS_SUGERIDOS, waConfigSchema } from './whatsapp.config';
import { WhatsappAgentService } from './whatsapp-agent.service';
import { WhatsappService, type Filtro } from './whatsapp.service';

const uuid = new ParseUUIDPipe();
const textoSchema = z.object({ texto: z.string().trim().min(1, 'Escreva a mensagem').max(4000) });
const modeloSchema = z.object({ nome: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Nome do modelo: letras minúsculas, números e _'), idioma: z.string().trim().max(10).default('pt_BR'), parametros: z.array(z.string().max(1000)).max(10).default([]) });
const mudarSchema = z.object({ status: z.enum(['aberta', 'resolvida']).optional(), aiEnabled: z.boolean().optional(), assumir: z.boolean().optional(), customerId: z.string().uuid().nullable().optional() });
const iniciarSchema = z.object({ customerId: z.string().uuid().optional(), phone: z.string().max(30).optional() }).refine((d) => d.customerId || d.phone, 'Diga a cliente ou o celular');
const carrinhoSchema = z.object({ itens: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(50) })).min(1).max(30) });
const produtoSchema = z.object({ productId: z.string().uuid() });
const conectarSchema = z.object({ telefone: z.string().trim().max(20).optional() });
const testeSchema = z.object({
  mensagens: z.array(z.object({ de: z.enum(['cliente', 'ia']), texto: z.string().trim().min(1).max(2000) })).min(1).max(40),
  especialistaId: z.string().max(40).nullish(),
  transferencias: z.number().int().min(0).max(20).optional(),
  customerId: z.string().uuid().nullish(),
  /** Configuração ainda não salva (testar antes de salvar). */
  config: z.unknown().optional(),
});
const FILTROS = ['abertas', 'minhas', 'equipe', 'ia', 'resolvidas', 'todas'];

const igual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Atendimento no WhatsApp (equipe). */
@Controller('whatsapp')
export class WhatsappController {
  constructor(
    private readonly wa: WhatsappService,
    private readonly agente: WhatsappAgentService,
  ) {}

  @Get('status')
  @RequiresPermission(PERMISSIONS.customerView)
  async status(@Ctx() ctx: RequestContext) {
    const canal = this.wa.canal;
    const cfg = await this.wa.config(ctx.tenantId);
    const gestao = ctx.permissions.includes('*') || ctx.permissions.includes(PERMISSIONS.settingsManage);
    let entrada: string | null = null;
    if (gestao && canal.provedor && canal.provedor !== 'evolution') {
      const base = `${(process.env.PUBLIC_URL ?? '').replace(/\/$/, '')}/v1/whatsapp`;
      const slug = await this.wa.slug(ctx.tenantId).catch(() => 'sua-loja');
      entrada = canal.provedor === 'meta' ? `${base}/meta/${slug}` : integ('WHATSAPP_INBOUND_SECRET') ? `${base}/in/${slug}/${integ('WHATSAPP_INBOUND_SECRET')}` : null;
    }
    return { ...canal, slug: await this.wa.slug(ctx.tenantId).catch(() => null), ia: { ligado: cfg.ligado, nome: cfg.nome }, entrada, faltaSegredo: canal.provedor !== null && canal.provedor !== 'meta' && canal.provedor !== 'evolution' && !integ('WHATSAPP_INBOUND_SECRET') };
  }

  @Get('config')
  @RequiresPermission(PERMISSIONS.settingsManage)
  config(@Ctx() ctx: RequestContext) {
    return this.wa.config(ctx.tenantId);
  }

  @Put('config')
  @RequiresPermission(PERMISSIONS.settingsManage)
  salvar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(waConfigSchema)) body: unknown) {
    return this.wa.salvarConfig(ctx.tenantId, body);
  }

  @Get('config/especialistas-sugeridos')
  @RequiresPermission(PERMISSIONS.settingsManage)
  sugeridos() {
    return ESPECIALISTAS_SUGERIDOS;
  }

  /** Testa a IA sem mandar nada para o WhatsApp. */
  @Post('config/test')
  @HttpCode(200)
  @RequiresPermission(PERMISSIONS.settingsManage)
  async testar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(testeSchema)) d: z.infer<typeof testeSchema>) {
    const config = d.config === undefined ? undefined : waConfigSchema.safeParse(d.config);
    if (config && !config.success) throw new BadRequestException(config.error.issues[0]?.message ?? 'Configuração inválida');
    try {
      return await this.agente.testar(ctx.tenantId, await this.wa.slug(ctx.tenantId), { ...d, config: config?.data });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Get('conversations')
  @RequiresPermission(PERMISSIONS.customerView)
  listar(@Ctx() ctx: RequestContext, @Query('filtro') filtro?: string, @Query('busca') busca?: string) {
    return this.wa.listar(ctx, (FILTROS.includes(filtro ?? '') ? filtro : 'abertas') as Filtro, busca?.slice(0, 60));
  }

  @Post('conversations')
  @RequiresPermission(PERMISSIONS.customerManage)
  iniciar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(iniciarSchema)) d: z.infer<typeof iniciarSchema>) {
    return this.wa.iniciar(ctx, d);
  }

  @Get('conversations/:id')
  @RequiresPermission(PERMISSIONS.customerView)
  abrir(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.wa.abrir(ctx, id);
  }

  @Get('conversations/:id/messages/:mid/media')
  @RequiresPermission(PERMISSIONS.customerView)
  async midia(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Param('mid', uuid) mid: string, @Res() res: Response) {
    const m = await this.wa.midia(ctx, id, mid);
    res.setHeader('content-type', m.mimetype.split(';')[0] || 'application/octet-stream');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.send(m.conteudo);
  }

  @Patch('conversations/:id')
  @RequiresPermission(PERMISSIONS.customerManage)
  mudar(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(mudarSchema)) d: z.infer<typeof mudarSchema>) {
    return this.wa.mudar(ctx, id, d);
  }

  /** Apaga a conversa do sistema; com ?ignorar=1, as próximas mensagens do número também não entram. */
  @Delete('conversations/:id')
  @RequiresPermission(PERMISSIONS.settingsManage)
  apagar(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('ignorar') ignorar?: string) {
    return this.wa.apagar(ctx, id, ignorar === '1');
  }

  @Delete('ignored/:phone')
  @RequiresPermission(PERMISSIONS.settingsManage)
  liberar(@Ctx() ctx: RequestContext, @Param('phone') phone: string) {
    if (!/^\d{8,15}$/.test(phone)) throw new BadRequestException('Telefone inválido.');
    return this.wa.liberar(ctx, phone);
  }

  @Post('conversations/:id/messages')
  @RequiresPermission(PERMISSIONS.customerManage)
  enviar(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(textoSchema)) d: z.infer<typeof textoSchema>) {
    return this.wa.enviar(ctx, id, d.texto);
  }

  @Post('conversations/:id/template')
  @RequiresPermission(PERMISSIONS.customerManage)
  modelo(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(modeloSchema)) d: z.infer<typeof modeloSchema>) {
    return this.wa.enviarModelo(ctx, id, d);
  }

  @Post('conversations/:id/product')
  @RequiresPermission(PERMISSIONS.customerManage)
  produto(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(produtoSchema)) d: z.infer<typeof produtoSchema>) {
    return this.wa.enviarProduto(ctx, id, d.productId);
  }

  /** Evolution API: situação da conexão do número (QR Code / código). */
  @Get('evolution')
  @RequiresPermission(PERMISSIONS.settingsManage)
  evolution() {
    return evoSituacao();
  }

  /** Mostra o QR Code, ou o código de pareamento quando vem o telefone (conectar sem QR). */
  @Post('evolution/connect')
  @RequiresPermission(PERMISSIONS.settingsManage)
  async evolutionConectar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(conectarSchema)) d: z.infer<typeof conectarSchema>) {
    const slug = await this.wa.slug(ctx.tenantId);
    return evoConectar(slug, d.telefone).catch(erroEvo);
  }

  @Post('evolution/logout')
  @RequiresPermission(PERMISSIONS.settingsManage)
  async evolutionSair() {
    await evoDesconectar().catch(erroEvo);
    return evoSituacao();
  }

  @Post('evolution/reset')
  @RequiresPermission(PERMISSIONS.settingsManage)
  async evolutionRecriar(@Ctx() ctx: RequestContext) {
    return evoRecriar(await this.wa.slug(ctx.tenantId)).catch(erroEvo);
  }

  @Post('conversations/:id/cart')
  @RequiresPermission(PERMISSIONS.customerManage)
  carrinho(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(carrinhoSchema)) d: z.infer<typeof carrinhoSchema>) {
    return this.wa.enviarCarrinho(ctx, id, d.itens);
  }
}

/** Webhooks dos provedores (sem login) e o carrinho do link (loja online). */
@Public()
@Controller()
export class WhatsappWebhookController {
  constructor(
    private readonly wa: WhatsappService,
    private readonly sender: WhatsappSender,
  ) {}

  /** Z-API, webhook genérico e teste: a URL leva um segredo (WHATSAPP_INBOUND_SECRET). */
  @Post('whatsapp/in/:slug/:secret')
  @HttpCode(200)
  async entrada(@Param('slug') slug: string, @Param('secret') secret: string, @Body() body: unknown) {
    const esperado = integ('WHATSAPP_INBOUND_SECRET');
    if (!esperado) throw new ServiceUnavailableException('Entrada de WhatsApp não configurada (WHATSAPP_INBOUND_SECRET).');
    if (!igual(secret, esperado)) throw new ForbiddenException();
    const p = this.sender.provider;
    if (!p || p.kind === 'meta') throw new ServiceUnavailableException('Provedor de WhatsApp sem entrada por esta URL.');
    return this.wa.receber(slug, p.parse(body));
  }

  /** Evolution API: o servidor entrega as mensagens aqui (o segredo é derivado do nome da instância). */
  @Post('whatsapp/evolution/:slug/:secret')
  @HttpCode(200)
  async evolutionEntrada(@Param('slug') slug: string, @Param('secret') secret: string, @Body() body: unknown) {
    const c = evoConfig();
    if (!c) throw new ServiceUnavailableException('Evolution API não configurada.');
    if (!igual(secret, evoSegredo(c.instancia))) throw new ForbiddenException();
    return this.wa.receber(slug, { messages: evoLer(body), statuses: [] });
  }

  /** API oficial: verificação do webhook pela Meta. */
  @Get('whatsapp/meta/:slug')
  verificar(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    const esperado = integ('META_WA_VERIFY_TOKEN');
    if (mode !== 'subscribe' || !esperado || !token || !igual(token, esperado)) throw new ForbiddenException();
    res.type('text/plain').send(String(challenge ?? ''));
  }

  @Post('whatsapp/meta/:slug')
  @HttpCode(200)
  async meta(@Param('slug') slug: string, @Req() req: Request & { rawBody?: Buffer }, @Headers('x-hub-signature-256') assinatura: string | undefined, @Body() body: unknown) {
    const p = this.sender.provider;
    const segredo = integ('META_WA_APP_SECRET');
    if (!p || p.kind !== 'meta' || !segredo) throw new ServiceUnavailableException('API oficial do WhatsApp não configurada.');
    if (!metaSignatureOk(segredo, req.rawBody, assinatura)) throw new ForbiddenException();
    return this.wa.receber(slug, p.parse(body));
  }

  @Get('shop/:slug/wa-carts/:id')
  carrinho(@Param('slug') slug: string, @Param('id') id: string) {
    if (!/^[\w-]{8,20}$/.test(id)) throw new BadRequestException('Link inválido.');
    return this.wa.carrinho(slug, id);
  }
}

/** Erro do servidor Evolution vira mensagem clara para a tela (400), em vez de erro interno. */
function erroEvo(e: unknown): never {
  if (e instanceof ErroEvolution) throw new BadRequestException(e.message);
  throw e;
}
