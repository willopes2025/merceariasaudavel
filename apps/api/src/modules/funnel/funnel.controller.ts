import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  PERMISSIONS,
  dealCreateSchema,
  dealNoteSchema,
  dealTaskSchema,
  dealUpdateSchema,
  funnelCreateSchema,
  stageSaveSchema,
  triggerSaveSchema,
  type DealCreateInput,
  type DealTaskInput,
  type DealUpdateInput,
  type StageSaveInput,
  type TriggerSaveInput,
} from '@mercearia/contracts';
import { Ctx, RequiresPermission } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { FunnelService } from './funnel.service';
import { TriggersService } from './triggers.service';

const uuid = new ParseUUIDPipe();
const feitaSchema = z.object({ done: z.boolean() });

/** Funil (CRM): quadro, cards, etapas, tarefas e gatilhos. */
@Controller('funnels')
export class FunnelController {
  constructor(
    private readonly funil: FunnelService,
    private readonly gatilhos: TriggersService,
  ) {}

  @Get()
  @RequiresPermission(PERMISSIONS.customerView)
  funis(@Ctx() ctx: RequestContext) {
    return this.funil.funis(ctx);
  }

  @Post()
  @RequiresPermission(PERMISSIONS.settingsManage)
  novoFunil(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(funnelCreateSchema)) d: { name: string }) {
    return this.funil.novoFunil(ctx, d.name);
  }

  @Get('summary')
  @RequiresPermission(PERMISSIONS.customerView)
  resumo(@Ctx() ctx: RequestContext) {
    return this.funil.resumo(ctx);
  }

  /** Card do lead ao lado da conversa do WhatsApp. */
  @Get('conversation/:id')
  @RequiresPermission(PERMISSIONS.customerView)
  porConversa(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.funil.porConversa(ctx, id);
  }

  @Get('tasks')
  @RequiresPermission(PERMISSIONS.customerView)
  tarefas(@Ctx() ctx: RequestContext, @Query('todas') todas?: string) {
    return this.funil.tarefas(ctx, todas !== '1');
  }

  @Post('sync')
  @RequiresPermission(PERMISSIONS.customerManage)
  sync(@Ctx() ctx: RequestContext) {
    return this.funil.sincronizarAgora(ctx);
  }

  @Get(':id/deals')
  @RequiresPermission(PERMISSIONS.customerView)
  quadro(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Query('busca') busca?: string, @Query('responsavel') responsavel?: string) {
    return this.funil.quadro(ctx, id, { busca, responsavel });
  }

  @Put(':id/stages')
  @RequiresPermission(PERMISSIONS.settingsManage)
  etapas(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(stageSaveSchema)) d: StageSaveInput) {
    return this.funil.salvarEtapas(ctx, id, d);
  }

  @Get(':id/triggers')
  @RequiresPermission(PERMISSIONS.customerView)
  listarGatilhos(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.gatilhos.listar(ctx, id);
  }

  @Post('triggers')
  @RequiresPermission(PERMISSIONS.settingsManage)
  criarGatilho(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(triggerSaveSchema)) d: TriggerSaveInput) {
    return this.gatilhos.criar(ctx, d);
  }

  @Put('triggers/:id')
  @RequiresPermission(PERMISSIONS.settingsManage)
  salvarGatilho(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(triggerSaveSchema)) d: TriggerSaveInput) {
    return this.gatilhos.salvar(ctx, id, d);
  }

  @Delete('triggers/:id')
  @RequiresPermission(PERMISSIONS.settingsManage)
  excluirGatilho(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.gatilhos.excluir(ctx, id);
  }

  @Post('deals')
  @RequiresPermission(PERMISSIONS.customerManage)
  criar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(dealCreateSchema)) d: DealCreateInput) {
    return this.funil.criar(ctx, d);
  }

  @Get('deals/:id')
  @RequiresPermission(PERMISSIONS.customerView)
  detalhe(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.funil.detalhe(ctx, id);
  }

  @Patch('deals/:id')
  @RequiresPermission(PERMISSIONS.customerManage)
  atualizar(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(dealUpdateSchema)) d: DealUpdateInput) {
    return this.funil.atualizar(ctx, id, d);
  }

  @Delete('deals/:id')
  @RequiresPermission(PERMISSIONS.settingsManage)
  excluir(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.funil.excluir(ctx, id);
  }

  @Post('deals/:id/notes')
  @RequiresPermission(PERMISSIONS.customerManage)
  nota(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(dealNoteSchema)) d: { text: string }) {
    return this.funil.nota(ctx, id, d.text);
  }

  @Post('deals/:id/tasks')
  @RequiresPermission(PERMISSIONS.customerManage)
  tarefa(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(dealTaskSchema)) d: DealTaskInput) {
    return this.funil.novaTarefa(ctx, id, d);
  }

  @Patch('tasks/:id')
  @RequiresPermission(PERMISSIONS.customerManage)
  concluir(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(feitaSchema)) d: { done: boolean }) {
    return this.funil.concluirTarefa(ctx, id, d.done);
  }
}
