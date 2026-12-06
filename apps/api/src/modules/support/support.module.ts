import { Module } from '@nestjs/common';
import { HubChamadosController, SupportController } from './support.controller';
import { SupportService } from './support.service';

/** Suporte: chamados para a Wide, ligados ao Hub. */
@Module({ controllers: [SupportController, HubChamadosController], providers: [SupportService] })
export class SupportModule {}
