import { WebhookController } from './webhook.controller.js';
import { WebhookService } from './webhook.service.js';
import { PublicApiGuard } from "./public.guard.js";
import { PublicReadService } from "./public.service.js";
import { PublicReadController } from "./public.controller.js";
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { IntegrationKeysController } from './keys.controller.js';
import { IntegrationKeysService } from './keys.service.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [WebhookController, IntegrationKeysController, PublicReadController],
  providers: [WebhookService, IntegrationKeysService, PublicReadService, PublicApiGuard],
  exports: [IntegrationKeysService],
})
export class IntegrationKeysModule {}
