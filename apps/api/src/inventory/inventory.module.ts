import { SuggestedDraftController } from '../replenishment/draft.controller.js';
import { SuggestedDraftService } from '../replenishment/draft.service.js';
import { ProcurementController } from '../replenishment/procurement.controller.js';
import { ProcurementService } from '../replenishment/procurement.service.js';
import { PolicyController } from '../replenishment/policy.controller.js';
import { PolicyService } from '../replenishment/policy.service.js';
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';

import { PrismaModule } from '../prisma/prisma.module.js';

import { InventoryController } from './inventory.controller.js';

import { InventorySettingsService } from './inventory-settings.service.js';

import { InventoryService } from './inventory.service.js';

@Module({
  imports: [PrismaModule, AuthModule],

  controllers: [InventoryController, PolicyController, ProcurementController, SuggestedDraftController],

  providers: [InventoryService, InventorySettingsService, PolicyService, ProcurementService, SuggestedDraftService],
})
export class InventoryModule {}
