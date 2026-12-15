import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ProductLotsController } from './product-lots.controller.js';
import { ProductLotsService } from './product-lots.service.js';

@Module({ imports: [PrismaModule, AuthModule], controllers: [ProductLotsController], providers: [ProductLotsService] })
export class ProductLotsModule {}
