import { Controller, Get, Header, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator.js';
import { PublicApiGuard, RequireScope } from './public.guard.js';
import { PublicPageQuery, PublicProductPage, PublicStockPage, PublicStockQuery, PublicWarehousePage } from './public.dto.js';
import { PublicReadService } from './public.service.js';

@ApiTags('Integration API v1')
@ApiBearerAuth('integrationKey')
@ApiUnauthorizedResponse({ description: 'Missing, invalid, expired or revoked organization API key' })
@ApiForbiddenResponse({ description: 'Insufficient scope' })
@Controller('public/v1/organizations/:organizationId')
// Skip the session JWT only here. Every route requires a scoped integration key.
@Public()
@UseGuards(PublicApiGuard)
export class PublicReadController {
  constructor(private readonly service: PublicReadService) {}

  @Get('products')
  @RequireScope('products:read')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List products', description: 'Requires products:read. Includes inactive products.' })
  @ApiOkResponse({ type: PublicProductPage })
  products(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: PublicPageQuery) {
    return this.service.products(org, query);
  }

  @Get('warehouses')
  @RequireScope('warehouses:read')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List warehouses', description: 'Requires warehouses:read. Includes inactive warehouses.' })
  @ApiOkResponse({ type: PublicWarehousePage })
  warehouses(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: PublicPageQuery) {
    return this.service.warehouses(org, query);
  }

  @Get('inventory')
  @RequireScope('inventory:read')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'List stock balances', description: 'Requires inventory:read. Quantities are decimal strings in base units.' })
  @ApiOkResponse({ type: PublicStockPage })
  inventory(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: PublicStockQuery) {
    return this.service.inventory(org, query);
  }
}
