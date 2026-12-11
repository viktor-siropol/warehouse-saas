import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ProductBarcodesController } from './product-barcodes.controller.js';
import { ProductBarcodesService } from './product-barcodes.service.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ProductBarcodesController],
  providers: [ProductBarcodesService],
})
export class ProductBarcodesModule {}
