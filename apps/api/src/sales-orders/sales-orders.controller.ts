import type { AuthenticatedRequest } from '../auth/types/auth-request.type.js';
// Step 14 business response contracts
import { ApiBearerAuth, ApiOkResponse, ApiCreatedResponse, ApiNoContentResponse } from '@nestjs/swagger';

import {
  SalesOrderCreatedResponseDto,
  SalesOrderDetailResponseDto,
  SalesOrderFulfilledResponseDto,
  SalesOrderItemResponseDto,
  SalesOrderListResponseDto,
  SalesOrderRecordResponseDto,
  SalesOrderReservedResponseDto,
} from '../common/dto/business-response.dto.js';

import {
  Body,
  Controller,
  Delete,
  Get,
  Req,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

import { Roles } from '../auth/decorators/roles.decorator.js';

import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';

import { RolesGuard } from '../auth/guards/roles.guard.js';

import type { AuthenticatedUser } from '../auth/types/auth.type.js';

import { MembershipRole } from '../generated/prisma/client.js';

import { AddSalesOrderItemDto } from './dto/add-sales-order-item.dto.js';

import { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';

import { FulfillSalesOrderDto } from './dto/fulfill-sales-order.dto.js';

import { ReserveSalesOrderDto } from './dto/reserve-sales-order.dto.js';

import { SalesOrdersService } from './sales-orders.service.js';
import { MoveSalesAllocationDto, SalesAllocationDto, SalesAllocationMoveResponseDto } from './dto/location-allocation.dto.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/sales-orders')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class SalesOrdersController {
  constructor(private readonly salesOrdersService: SalesOrdersService) {}

  @Get()
  @ApiOkResponse({ type: [SalesOrderListResponseDto] })
  @Header('Cache-Control', 'private, no-store')
  findAll(
    @Req() req: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,
  ) {
    return this.salesOrdersService.findAll(organizationId, {
      userId: req.user?.id ?? '', membership: req.membership, organizationId,
    });
  }

  @Get(':salesOrderId')
  @ApiOkResponse({ type: SalesOrderDetailResponseDto })
  @Header('Cache-Control', 'private, no-store')
  findOne(
    @Req() req: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,
  ) {
    return this.salesOrdersService.findOne(organizationId, salesOrderId, {
      userId: req.user?.id ?? '', membership: req.membership, organizationId,
    });
  }

  @Post()
  @ApiCreatedResponse({ type: SalesOrderCreatedResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  create(
    @Req() storageRequest: AuthenticatedRequest,
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: CreateSalesOrderDto,
  ) {
    return this.salesOrdersService.create(organizationId, user.id, dto, {
      userId: storageRequest.user?.id ?? '', organizationId, membership: storageRequest.membership,
    });
  }

  @Post(':salesOrderId/items')
  @ApiCreatedResponse({ type: SalesOrderItemResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  addItem(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @Body()
    dto: AddSalesOrderItemDto,
  ) {
    return this.salesOrdersService.addItem(organizationId, salesOrderId, dto);
  }

  @Delete(':salesOrderId/items/:itemId')
  @ApiNoContentResponse()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  async removeItem(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @Param('itemId', ParseUUIDPipe)
    itemId: string,
  ): Promise<void> {
    await this.salesOrdersService.removeItem(
      organizationId,
      salesOrderId,
      itemId,
    );
  }

  @Post(':salesOrderId/confirm')
  @ApiCreatedResponse({ type: SalesOrderRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  confirm(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @CurrentUser()
    user: AuthenticatedUser,
  ) {
    return this.salesOrdersService.confirm(
      organizationId,
      salesOrderId,
      user.id,
    );
  }

  @Post(':salesOrderId/reservations')
  @ApiCreatedResponse({ type: SalesOrderReservedResponseDto })
  @Roles(
    MembershipRole.OWNER,
    MembershipRole.ADMIN,
    MembershipRole.MANAGER,
    MembershipRole.WORKER,
  )
  reserve(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: ReserveSalesOrderDto,
  ) {
    return this.salesOrdersService.reserve(
      organizationId,
      salesOrderId,
      user.id,
      dto,
    );
  }

  @Post(':salesOrderId/fulfillments')
  @ApiCreatedResponse({ type: SalesOrderFulfilledResponseDto })
  @Roles(
    MembershipRole.OWNER,
    MembershipRole.ADMIN,
    MembershipRole.MANAGER,
    MembershipRole.WORKER,
  )
  fulfill(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: FulfillSalesOrderDto,
  ) {
    return this.salesOrdersService.fulfill(
      organizationId,
      salesOrderId,
      user.id,
      dto,
    );
  }

  @Get(':salesOrderId/allocations')
  @ApiOkResponse({ type: [SalesAllocationDto] })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  listAllocations(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('salesOrderId', ParseUUIDPipe) salesOrderId: string,
  ) {
    return this.salesOrdersService.listAllocations(organizationId, salesOrderId);
  }

  @Post(':salesOrderId/picks')
  @ApiCreatedResponse({ type: SalesAllocationMoveResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  pick(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('salesOrderId', ParseUUIDPipe) salesOrderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MoveSalesAllocationDto,
  ) {
    return this.salesOrdersService.moveReservedStock(organizationId, salesOrderId, user.id, dto, 'pick');
  }

  @Post(':salesOrderId/packs')
  @ApiCreatedResponse({ type: SalesAllocationMoveResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  pack(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('salesOrderId', ParseUUIDPipe) salesOrderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MoveSalesAllocationDto,
  ) {
    return this.salesOrdersService.moveReservedStock(organizationId, salesOrderId, user.id, dto, 'pack');
  }

  @Post(':salesOrderId/shipping-staging')
  @ApiCreatedResponse({ type: SalesAllocationMoveResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  stageForShipping(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('salesOrderId', ParseUUIDPipe) salesOrderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MoveSalesAllocationDto,
  ) {
    return this.salesOrdersService.moveReservedStock(organizationId, salesOrderId, user.id, dto, 'stage');
  }

  @Post(':salesOrderId/shipments')
  @ApiCreatedResponse({ type: SalesOrderFulfilledResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER, MembershipRole.WORKER)
  ship(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('salesOrderId', ParseUUIDPipe) salesOrderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: FulfillSalesOrderDto,
  ) {
    return this.salesOrdersService.fulfill(organizationId, salesOrderId, user.id, dto, true);
  }

  @Post(':salesOrderId/cancel')
  @ApiCreatedResponse({ type: SalesOrderRecordResponseDto })
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  cancel(
    @Param('organizationId', ParseUUIDPipe)
    organizationId: string,

    @Param('salesOrderId', ParseUUIDPipe)
    salesOrderId: string,

    @CurrentUser()
    user: AuthenticatedUser,
  ) {
    return this.salesOrdersService.cancel(
      organizationId,
      salesOrderId,
      user.id,
    );
  }
}
