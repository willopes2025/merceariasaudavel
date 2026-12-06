import { Module } from '@nestjs/common';
import { SetupController } from './setup.controller';
import { HubImplantacaoController } from './hub.controller';
import { SetupService } from './setup.service';

/** Pendências de implantação. */
@Module({ controllers: [SetupController, HubImplantacaoController], providers: [SetupService] })
export class SetupModule {}
