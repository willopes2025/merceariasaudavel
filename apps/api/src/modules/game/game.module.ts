import { Module } from '@nestjs/common';
import { GameController, GamePlayController } from './game.controller';
import { GameService } from './game.service';

@Module({ controllers: [GameController, GamePlayController], providers: [GameService] })
export class GameModule {}
