import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { StocktakeVersionDto } from './stocktakes.dto.js';
import { CountingPageDto, CountingQueryDto, CountingResultDto, CountingVersionDto, PhysicalCountDto } from './counting.dto.js';
import { CountingService } from './counting.service.js';

const supervisors = [MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER] as const;

@ApiBearerAuth()
@Controller('organizations/:organizationId/stocktakes/:stocktakeId')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class CountingController {
  constructor(private readonly service: CountingService) {}

  @Get('lines')
  @ApiOkResponse({ type: CountingPageDto })
  lines(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @Query() query: CountingQueryDto) {
    return this.service.lines(org, id, query);
  }

  @Post('lines/:lineId/count')
  @Roles(...supervisors, MembershipRole.WORKER)
  @HttpCode(200)
  @ApiOkResponse({ type: CountingResultDto })
  count(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string, @CurrentUser() user: AuthenticatedUser, @Body() input: PhysicalCountDto) {
    return this.service.change(org, id, user.id, input.version, { op: 'count', lineId, lineVersion: input.lineVersion, countedQuantity: input.countedQuantity });
  }

  @Post('submit')
  @Roles(...supervisors, MembershipRole.WORKER)
  @HttpCode(200)
  @ApiOkResponse({ type: CountingResultDto })
  submit(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: StocktakeVersionDto) {
    return this.service.change(org, id, user.id, input.version, { op: 'submit' });
  }

  @Post('lines/:lineId/recount')
  @Roles(...supervisors)
  @HttpCode(200)
  @ApiOkResponse({ type: CountingResultDto })
  recount(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @Param('lineId', ParseUUIDPipe) lineId: string, @CurrentUser() user: AuthenticatedUser, @Body() input: CountingVersionDto) {
    return this.service.change(org, id, user.id, input.version, { op: 'recount', lineId, lineVersion: input.lineVersion });
  }
}
