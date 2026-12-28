import { StocktakeHistoryController } from './history.controller.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { ReconciliationService } from './reconciliation.service.js';
import { CountingController } from './counting.controller.js';
import { CountingService } from './counting.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StocktakesController } from './stocktakes.controller.js';
import { StocktakesService } from './stocktakes.service.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [StocktakesController, CountingController, ReconciliationController, StocktakeHistoryController],
  providers: [StocktakesService, CountingService, ReconciliationService],
})
export class StocktakesModule {}
