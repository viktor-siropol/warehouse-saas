import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { WarehouseLocationsController } from './warehouse-locations.controller.js';
import { WarehouseLocationsService } from './warehouse-locations.service.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [WarehouseLocationsController],
  providers: [WarehouseLocationsService],
})
export class WarehouseLocationsModule {}
