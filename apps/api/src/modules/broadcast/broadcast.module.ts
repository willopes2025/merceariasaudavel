import { Module } from '@nestjs/common';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import { TemplatesController, TemplatesService } from './templates';

/** Disparos de WhatsApp e origem dos anúncios. */
@Module({ controllers: [BroadcastController, TemplatesController], providers: [BroadcastService, TemplatesService], exports: [TemplatesService] })
export class BroadcastModule {}
