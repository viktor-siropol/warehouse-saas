import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { PolicyViewDto, SavePolicyDto } from './policy.dto.js';
import { PolicyService } from './policy.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/warehouses/:warehouseId/inventory/:productId/replenishment-policy')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class PolicyController {
  constructor(private readonly service: PolicyService) {}

  @Get()
  @ApiOkResponse({ type: PolicyViewDto })
  get(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @Param('productId', ParseUUIDPipe) productId: string) {
    return this.service.read({ organizationId, warehouseId, productId });
  }

  @Put()
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @ApiOkResponse({ type: PolicyViewDto })
  save(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: SavePolicyDto) {
    return this.service.save({ organizationId, warehouseId, productId }, user.id, input);
  }
}
