import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { PERMISSIONS, integrationGenerateSchema, integrationsSaveSchema, type IntegrationsSaveInput } from '@mercearia/contracts';
import { Ctx, RequiresPermission } from '../../common/auth/decorators';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { IntegrationsService } from './integrations.service';

@Controller('settings/integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @RequiresPermission(PERMISSIONS.settingsManage)
  report(@Ctx() ctx: RequestContext) {
    return this.integrations.report(ctx);
  }

  @Put()
  @RequiresPermission(PERMISSIONS.settingsManage)
  save(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(integrationsSaveSchema)) d: IntegrationsSaveInput) {
    return this.integrations.save(ctx, d);
  }

  @Post('generate')
  @RequiresPermission(PERMISSIONS.settingsManage)
  generate(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(integrationGenerateSchema)) d: { key: string }) {
    return this.integrations.generate(ctx, d.key);
  }
}
