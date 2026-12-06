import { Module } from '@nestjs/common';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

/** Suporte: chamados para a Wide, que vivem no Hub (ponte do suporte). */
@Module({ controllers: [SupportController], providers: [SupportService] })
export class SupportModule {}
