import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import {
  AuthorizeSerialReturnDto, RestockSerialReturnDto, SerialHistoryEventDto,
  SerialHistoryQueryDto, SerialReturnResponseDto,
} from './serial-returns.dto.js';
import { SerialReturnsService } from './serial-returns.service.js';

const supervisors = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER] as const;

@ApiBearerAuth()
@Controller('organizations/:organizationId/products/:productId/serials/:serialId')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class SerialReturnsController {
  constructor(private readonly returns: SerialReturnsService) {}

  @Get('traceability')
  @ApiOkResponse({ type: [SerialHistoryEventDto] })
  trace(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @Query() query: SerialHistoryQueryDto,
  ) {
    return this.returns.trace({ organizationId, productId, serialId }, query);
  }

  @Get('returns')
  @Roles(...supervisors)
  @ApiOkResponse({ type: [SerialReturnResponseDto] })
  list(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @Query() query: SerialHistoryQueryDto,
  ) {
    return this.returns.list({ organizationId, productId, serialId }, query);
  }

  @Post('returns')
  @Roles(...supervisors)
  @ApiCreatedResponse({ type: SerialReturnResponseDto })
  authorize(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AuthorizeSerialReturnDto,
  ) {
    return this.returns.authorize({ organizationId, productId, serialId }, user.id, dto);
  }

  @Post('returns/:returnId/receive')
  @Roles(...supervisors, MembershipRole.WORKER)
  @HttpCode(200)
  @ApiOkResponse({ type: SerialReturnResponseDto })
  receive(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.returns.transition({ organizationId, productId, serialId }, returnId, user.id, 'receive');
  }

  @Post('returns/:returnId/restock')
  @Roles(...supervisors)
  @HttpCode(200)
  @ApiOkResponse({ type: SerialReturnResponseDto })
  restock(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RestockSerialReturnDto,
  ) {
    return this.returns.transition({ organizationId, productId, serialId }, returnId, user.id, 'restock', dto.locationId);
  }

  @Post('returns/:returnId/dispose')
  @Roles(...supervisors)
  @HttpCode(200)
  @ApiOkResponse({ type: SerialReturnResponseDto })
  dispose(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('serialId', ParseUUIDPipe) serialId: string,
    @Param('returnId', ParseUUIDPipe) returnId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.returns.transition({ organizationId, productId, serialId }, returnId, user.id, 'dispose');
  }
}
