import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { CreateWarehouseLocationDto, RenameWarehouseLocationDto, SetWarehouseLocationStatusDto, WarehouseLocationResponseDto } from './dto/location.dto.js';
import { WarehouseLocationsService } from './warehouse-locations.service.js';
import { LocationStockItemDto, LocationStockTransferResponseDto, TransferLocationStockDto } from './dto/location-stock.dto.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/warehouses/:warehouseId/locations')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class WarehouseLocationsController {
  constructor(private readonly locations: WarehouseLocationsService) {}

  @Get()
  @ApiOkResponse({ type: [WarehouseLocationResponseDto] })
  list(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string) {
    return this.locations.findAll(organizationId, warehouseId);
  }

  @Post()
  @ApiCreatedResponse({ type: WarehouseLocationResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  create(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateWarehouseLocationDto) {
    return this.locations.create(organizationId, warehouseId, user.id, dto);
  }

  @Get(':locationId/inventory')
  @ApiOkResponse({ type: [LocationStockItemDto] })
  inventory(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string) {
    return this.locations.findInventory(organizationId, warehouseId, locationId);
  }

  @Post('transfers')
  @ApiCreatedResponse({ type: LocationStockTransferResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  transfer(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: TransferLocationStockDto) {
    return this.locations.transfer(organizationId, warehouseId, user.id, dto);
  }

  @Patch(':locationId/status')
  @ApiOkResponse({ type: WarehouseLocationResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  setStatus(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: SetWarehouseLocationStatusDto) {
    return this.locations.setStatus(organizationId, warehouseId, locationId, user.id, dto.isActive);
  }

  @Patch(':locationId')
  @ApiOkResponse({ type: WarehouseLocationResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  rename(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('warehouseId', ParseUUIDPipe) warehouseId: string,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: RenameWarehouseLocationDto) {
    return this.locations.rename(organizationId, warehouseId, locationId, user.id, dto);
  }
}
