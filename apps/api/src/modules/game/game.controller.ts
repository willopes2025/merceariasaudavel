import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  PERMISSIONS,
  gameGiftSchema,
  gameInviteSchema,
  type GameInviteInput,
  gameRedeemSchema,
  gameResultSchema,
  gameSettingsSchema,
  gameStartSchema,
  type GameGiftInput,
  type GameRedeemInput,
  type GameResultInput,
  type GameSettings,
  type GameStartInput,
} from '@mercearia/contracts';
import { Ctx, Public, RequiresPermission } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { GameService } from './game.service';

const uuid = new ParseUUIDPipe();

/** Jogo do estilingue: configuração e participantes (equipe). */
@Controller('game')
export class GameController {
  constructor(private readonly game: GameService) {}

  @Get('settings')
  @RequiresPermission(PERMISSIONS.campaignManage)
  settings(@Ctx() ctx: RequestContext) {
    return this.game.settings(ctx);
  }

  @Put('settings')
  @RequiresPermission(PERMISSIONS.campaignManage)
  saveSettings(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(gameSettingsSchema)) body: GameSettings) {
    return this.game.saveSettings(ctx, body);
  }

  @Get('plays')
  @RequiresPermission(PERMISSIONS.customerView)
  plays(@Ctx() ctx: RequestContext, @Query('q') q?: string) {
    return this.game.overview(ctx, q);
  }

  @Post('plays/:id/redeem')
  @RequiresPermission(PERMISSIONS.customerManage)
  redeem(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(gameRedeemSchema)) body: GameRedeemInput) {
    return this.game.redeem(ctx, id, body.redeemed);
  }

  @Post('gifts/:id/redeem')
  @RequiresPermission(PERMISSIONS.customerManage)
  redeemGift(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(gameRedeemSchema)) body: GameRedeemInput) {
    return this.game.redeemGift(ctx, id, body.redeemed);
  }

  @Post('invite')
  @RequiresPermission(PERMISSIONS.customerManage)
  invite(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(gameInviteSchema)) body: GameInviteInput) {
    return this.game.invite(ctx, body);
  }

  @Post('plays/:id/release')
  @RequiresPermission(PERMISSIONS.customerManage)
  release(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.game.release(ctx, id);
  }
}

/** Página do jogo (/jogo): sem login, pela loja do endereço. */
@Public()
@Controller('game-play/:slug')
export class GamePlayController {
  constructor(private readonly game: GameService) {}

  @Get()
  config(@Param('slug') slug: string) {
    return this.game.publicConfig(slug);
  }

  @Post('plays')
  start(@Param('slug') slug: string, @Body(new ZodValidationPipe(gameStartSchema)) body: GameStartInput, @Req() req: Request) {
    return this.game.start(slug, body, req.ip ?? 'desconhecido');
  }

  @Post('plays/:id/result')
  result(@Param('slug') slug: string, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(gameResultSchema)) body: GameResultInput) {
    return this.game.result(slug, id, body);
  }

  @Post('plays/:id/gift')
  gift(@Param('slug') slug: string, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(gameGiftSchema)) body: GameGiftInput) {
    return this.game.gift(slug, id, body);
  }
}
