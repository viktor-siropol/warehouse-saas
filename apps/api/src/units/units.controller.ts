import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { AddUnitPackageDto, CreateUnitProfileDto, EditUnitPackageDto, PreviewUnitDto, UnitPreviewViewDto, UnitProfileViewDto } from './units.dto.js';
import { UnitsService } from './units.service.js';

const managers = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER] as const;

@ApiBearerAuth()
@Controller('organizations/:organizationId/products/:productId/units')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get()
  @ApiOkResponse({ type: UnitProfileViewDto })
  get(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string) {
    return this.units.get({ organizationId, productId });
  }

  @Post()
  @Roles(...managers)
  @ApiCreatedResponse({ type: UnitProfileViewDto })
  create(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: CreateUnitProfileDto) {
    return this.units.create({ organizationId, productId }, user.id, input.baseCode);
  }

  @Post('packages')
  @Roles(...managers)
  @ApiCreatedResponse({ type: UnitProfileViewDto })
  add(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: AddUnitPackageDto) {
    return this.units.change({ organizationId, productId }, user.id, input);
  }

  @Patch('packages/:packageId')
  @Roles(...managers)
  @ApiOkResponse({ type: UnitProfileViewDto })
  edit(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: EditUnitPackageDto) {
    return this.units.change({ organizationId, productId }, user.id, input, packageId);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOkResponse({ type: UnitPreviewViewDto })
  preview(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string, @Body() input: PreviewUnitDto) {
    return this.units.preview({ organizationId, productId }, input);
  }
}
