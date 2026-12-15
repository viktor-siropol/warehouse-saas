import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { CreateProductLotDto, LotInventoryResponseDto, ProductLotResponseDto, RecallProductLotDto, LotTraceResponseDto } from './dto/lot.dto.js';
import { ProductLotsService } from './product-lots.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/products/:productId/lots')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class ProductLotsController {
  constructor(private readonly lots: ProductLotsService) {}

  @Get()
  @ApiOkResponse({ type: [ProductLotResponseDto] })
  list(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string) {
    return this.lots.findAll(organizationId, productId);
  }

  @Post()
  @ApiCreatedResponse({ type: ProductLotResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  create(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateProductLotDto) {
    return this.lots.create(organizationId, productId, user.id, dto);
  }

  @Get(':lotId/inventory')
  @ApiOkResponse({ type: [LotInventoryResponseDto] })
  inventory(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('lotId', ParseUUIDPipe) lotId: string) {
    return this.lots.findInventory(organizationId, productId, lotId);
  }

  @Post(':lotId/recall')
  @HttpCode(200)
  @ApiOkResponse({ type: ProductLotResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  recall(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('lotId', ParseUUIDPipe) lotId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: RecallProductLotDto) {
    return this.lots.recall(organizationId, productId, lotId, user.id, dto);
  }

  @Get(':lotId/trace')
  @ApiOkResponse({ type: LotTraceResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  trace(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('lotId', ParseUUIDPipe) lotId: string) {
    return this.lots.trace(organizationId, productId, lotId);
  }
}
