import { Module } from '@nestjs/common';
import { FunnelModule } from '../funnel/funnel.module';
import { GameController, GamePlayController } from './game.controller';
import { GameService } from './game.service';

@Module({ imports: [FunnelModule], controllers: [GameController, GamePlayController], providers: [GameService] })
export class GameModule {}
