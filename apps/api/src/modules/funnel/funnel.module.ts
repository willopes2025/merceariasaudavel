import { Module } from '@nestjs/common';
import { FunnelController } from './funnel.controller';
import { FunnelService } from './funnel.service';
import { TriggerEngine } from './trigger.engine';
import { TriggersService } from './triggers.service';

/** Funil (CRM) no modelo da Aritana. */
@Module({ controllers: [FunnelController], providers: [FunnelService, TriggerEngine, TriggersService], exports: [FunnelService] })
export class FunnelModule {}
