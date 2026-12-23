import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { ListProductSerialsDto, ProductSerialResponseDto } from './product-serials.dto.js';
import { ProductSerialsService } from './product-serials.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/products/:productId/serials')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class ProductSerialsController {
  constructor(private readonly serials: ProductSerialsService) {}

  @Get()
  @ApiOkResponse({ type: [ProductSerialResponseDto] })
  list(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string, @Query() query: ListProductSerialsDto) {
    return this.serials.findAll(organizationId, productId, query);
  }

  @Get(':serialId')
  @ApiOkResponse({ type: ProductSerialResponseDto })
  detail(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string) {
    return this.serials.findOne(organizationId, productId, serialId);
  }
}
