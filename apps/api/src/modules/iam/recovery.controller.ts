import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { PERMISSIONS, forgotPasswordSchema, recoverySettingsSchema, resetPasswordSchema, type ForgotPasswordInput, type RecoverySettings, type ResetPasswordInput } from '@mercearia/contracts';
import { Ctx, Public, RequiresPermission } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { AuthService } from './auth.service';
import { RecoveryService } from './recovery.service';

/** Esqueci a senha (público) e para onde vai o código (Configurações › Recuperação de senha). */
@Controller()
export class RecoveryController {
  constructor(
    private readonly recovery: RecoveryService,
    private readonly auth: AuthService,
  ) {}

  @Public()
  @Post('auth/forgot')
  @HttpCode(200)
  forgot(@Body(new ZodValidationPipe(forgotPasswordSchema)) d: ForgotPasswordInput) {
    return this.recovery.pedir(d.login);
  }

  /** Confere o código, grava a nova senha e já entra no sistema. */
  @Public()
  @Post('auth/reset')
  @HttpCode(200)
  async reset(@Body(new ZodValidationPipe(resetPasswordSchema)) d: ResetPasswordInput) {
    const { email } = await this.recovery.trocar(d.login, d.code, d.newPassword);
    return this.auth.login(email, d.newPassword);
  }

  @Get('settings/recovery')
  @RequiresPermission(PERMISSIONS.settingsManage)
  config(@Ctx() ctx: RequestContext) {
    return this.recovery.config(ctx);
  }

  @Put('settings/recovery')
  @RequiresPermission(PERMISSIONS.settingsManage)
  salvar(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(recoverySettingsSchema)) d: RecoverySettings) {
    return this.recovery.salvar(ctx, d);
  }

  @Post('settings/recovery/test')
  @HttpCode(200)
  @RequiresPermission(PERMISSIONS.settingsManage)
  testar(@Ctx() ctx: RequestContext) {
    return this.recovery.testar(ctx);
  }
}
