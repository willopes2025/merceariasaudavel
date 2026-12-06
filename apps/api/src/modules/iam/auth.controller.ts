import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { loginSchema, passwordChangeSchema, type LoginInput, type PasswordChangeInput } from '@mercearia/contracts';
import { AllowPendingPassword, Ctx, Public } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodValidationPipe(loginSchema)) body: LoginInput) {
    return this.auth.login(body.email, body.password);
  }

  /** Quem está logado agora (o front chama ao abrir, para montar o menu). */
  @Get('me')
  @AllowPendingPassword()
  me(@Ctx() ctx: RequestContext) {
    return this.auth.me(ctx);
  }

  /** A própria pessoa troca a senha (obrigatório no primeiro acesso com senha provisória). */
  @Post('password')
  @HttpCode(200)
  @AllowPendingPassword()
  password(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(passwordChangeSchema)) body: PasswordChangeInput) {
    return this.auth.changePassword(ctx, body);
  }
}
