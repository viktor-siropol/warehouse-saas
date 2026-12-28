import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { StocktakeResponseDto, StocktakeVersionDto } from './stocktakes.dto.js';
import { ReconcileDto } from './reconciliation.dto.js';
import { ReconciliationService } from './reconciliation.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/stocktakes/:stocktakeId')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class ReconciliationController {
  constructor(private readonly service: ReconciliationService) {}

  @Post('approve')
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @HttpCode(200)
  @ApiOkResponse({ type: StocktakeResponseDto })
  approve(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: StocktakeVersionDto) {
    return this.service.run(org, id, user.id, input.version);
  }

  @Post('reconcile')
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @HttpCode(200)
  @ApiOkResponse({ type: StocktakeResponseDto })
  reconcile(@Param('organizationId', ParseUUIDPipe) org: string, @Param('stocktakeId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: ReconcileDto) {
    return this.service.run(org, id, user.id, input.version, input);
  }
}
