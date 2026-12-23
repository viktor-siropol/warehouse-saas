import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ProductSerialsController } from './product-serials.controller.js';
import { ProductSerialsService } from './product-serials.service.js';

import { SerialReturnsController } from './serial-returns.controller.js';
import { SerialReturnsService } from './serial-returns.service.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ProductSerialsController, SerialReturnsController],
  providers: [ProductSerialsService, SerialReturnsService],
})
export class ProductSerialsModule {}
