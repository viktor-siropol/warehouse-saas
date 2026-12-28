import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { CreateStocktakeDto, ListStocktakesDto, StocktakeResponseDto, StocktakeVersionDto } from './stocktakes.dto.js';
import { StocktakesService } from './stocktakes.service.js';

const supervisors = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER] as const;

@ApiBearerAuth()
@Controller('organizations/:organizationId/stocktakes')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class StocktakesController {
  constructor(private readonly service: StocktakesService) {}

  @Get()
  @ApiOkResponse({ type: [StocktakeResponseDto] })
  list(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: ListStocktakesDto) {
    return this.service.list(org, query);
  }

  @Get(':stocktakeId')
  @ApiOkResponse({ type: StocktakeResponseDto })
  detail(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string) {
    return this.service.detail(org, id);
  }

  @Post()
  @Roles(...supervisors)
  @ApiCreatedResponse({ type: StocktakeResponseDto })
  create(@Param('organizationId', ParseUUIDPipe) org: string, @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateStocktakeDto) {
    return this.service.create(org, user.id, input.warehouseId);
  }

  @Post(':stocktakeId/start')
  @HttpCode(200)
  @Roles(...supervisors)
  @ApiOkResponse({ type: StocktakeResponseDto })
  start(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: StocktakeVersionDto) {
    return this.service.change(org, id, user.id, input.version, 'start');
  }

  @Post(':stocktakeId/cancel')
  @HttpCode(200)
  @Roles(...supervisors)
  @ApiOkResponse({ type: StocktakeResponseDto })
  cancel(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: StocktakeVersionDto) {
    return this.service.change(org, id, user.id, input.version, 'cancel');
  }
}
