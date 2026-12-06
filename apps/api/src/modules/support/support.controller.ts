import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { supportCancelSchema, supportReplySchema, supportTicketSchema, type SupportReplyInput, type SupportTicketInput } from '@mercearia/contracts';
import { Ctx } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { SupportService } from './support.service';

/** Suporte da Wide: qualquer pessoa da equipe abre e acompanha chamados (eles vivem no Hub da Wide). */
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  listar() {
    return this.support.listar();
  }

  @Get(':numero')
  ver(@Param('numero', ParseIntPipe) numero: number) {
    return this.support.ver(numero);
  }

  @Post()
  abrir(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(supportTicketSchema)) d: SupportTicketInput) {
    return this.support.abrir(ctx, d);
  }

  @Post(':numero/messages')
  responder(@Ctx() ctx: RequestContext, @Param('numero', ParseIntPipe) numero: number, @Body(new ZodValidationPipe(supportReplySchema)) d: SupportReplyInput) {
    return this.support.responder(ctx, numero, d);
  }

  @Post(':numero/cancel')
  @HttpCode(200)
  cancelar(@Ctx() ctx: RequestContext, @Param('numero', ParseIntPipe) numero: number, @Body(new ZodValidationPipe(supportCancelSchema)) d: { reason?: string | null }) {
    return this.support.cancelar(ctx, numero, d.reason ?? null);
  }
}
