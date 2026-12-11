import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { BarcodeLookupResponseDto, BarcodeValueDto, ProductBarcodeResponseDto } from './dto/barcode.dto.js';
import { ProductBarcodesService } from './product-barcodes.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class ProductBarcodesController {
  constructor(private readonly barcodes: ProductBarcodesService) {}

  @Get('products/:productId/barcodes')
  @ApiOkResponse({ type: [ProductBarcodeResponseDto] })
  list(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string) {
    return this.barcodes.findAll(organizationId, productId);
  }

  @Post('products/:productId/barcodes')
  @ApiCreatedResponse({ type: ProductBarcodeResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  add(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: BarcodeValueDto) {
    return this.barcodes.add(organizationId, productId, user.id, dto);
  }

  @Get('product-barcodes/lookup')
  @ApiOkResponse({ type: BarcodeLookupResponseDto })
  lookup(@Param('organizationId', ParseUUIDPipe) organizationId: string, @Query() dto: BarcodeValueDto) {
    return this.barcodes.lookup(organizationId, dto);
  }

  @Delete('products/:productId/barcodes/:barcodeId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Barcode removed' })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  remove(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('barcodeId', ParseUUIDPipe) barcodeId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.barcodes.remove(organizationId, productId, barcodeId, user.id);
  }
}
