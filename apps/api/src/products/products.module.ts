import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';

import { PrismaModule } from '../prisma/prisma.module.js';

import { ProductsController } from './products.controller.js';

import { ProductsService } from './products.service.js';

import { UnitsController } from '../units/units.controller.js';
import { UnitsService } from '../units/units.service.js';

@Module({
  imports: [PrismaModule, AuthModule],

  controllers: [ProductsController, UnitsController],

  providers: [ProductsService, UnitsService],
})
export class ProductsModule {}
