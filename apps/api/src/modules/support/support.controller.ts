import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { supportReplySchema, supportTicketSchema, type SupportTicketInput } from '@mercearia/contracts';
import { Ctx, Public } from '../../common/auth/decorators';
import { PrismaService } from '../../common/prisma/prisma.service';
import { setContext, type RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { SupportService } from './support.service';

const uuid = new ParseUUIDPipe();

/** Suporte da Wide: qualquer pessoa da equipe abre e acompanha chamados. */
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  listar(@Ctx() ctx: RequestContext) {
    return this.support.listar(ctx);
  }

  @Get(':id')
  abrir(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.support.abrir(ctx, id);
  }

  @Post()
  criar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(supportTicketSchema)) d: SupportTicketInput) {
    return this.support.criar(ctx, d);
  }

  @Post(':id/messages')
  responder(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(supportReplySchema)) d: { text: string }) {
    return this.support.responder(ctx, id, d.text);
  }
}

const sincronizar = z.object({
  numero: z.number().int().positive(),
  token: z.string().min(8).max(100),
  status: z.string().max(30),
  mensagens: z.array(z.object({ autor: z.enum(['cliente', 'wide']), nome: z.string().max(120).nullable().optional().transform((v) => v ?? null), texto: z.string().max(10000), em: z.string() })).max(500),
  enviadas: z.array(z.string().uuid()).max(500).default([]),
});

/** Ponte com o Hub (mesma chave HUB_CHAVE da implantação): o Hub busca os chamados e devolve as respostas. */
@Controller('hub/chamados')
export class HubChamadosController {
  constructor(
    private readonly support: SupportService,
    private readonly prisma: PrismaService,
  ) {}

  private async conferir(chave?: string) {
    const certa = process.env.HUB_CHAVE?.trim();
    if (!certa) throw new UnauthorizedException('Ponte com o Hub desligada (falta HUB_CHAVE).');
    if (!timingSafeEqual(createHash('sha256').update(certa).digest(), createHash('sha256').update(chave ?? '').digest())) throw new UnauthorizedException('Chave do Hub inválida.');
    const tenantId = process.env.HUB_TENANT_ID?.trim() || (await this.prisma.tenant.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id;
    if (!tenantId) throw new UnauthorizedException('Nenhuma organização cadastrada.');
    setContext({ tenantId, userId: '', storeIds: [], permissions: ['*'] });
    return tenantId;
  }

  @Get()
  @Public()
  async pendentes(@Headers('x-hub-chave') chave?: string) {
    return { sistema: 'Mercearia Saudável', chamados: await this.support.pendentesParaHub(await this.conferir(chave)) };
  }

  @Post(':id')
  @Public()
  async sincronizar(@Headers('x-hub-chave') chave: string | undefined, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(sincronizar)) d: z.infer<typeof sincronizar>) {
    return this.support.sincronizarDoHub(await this.conferir(chave), id, d);
  }
}
