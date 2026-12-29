import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiConflictResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { SuggestedDraftDto, SuggestedDraftViewDto } from './draft.dto.js';
import { SuggestedDraftService } from './draft.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/procurement-suggestions')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class SuggestedDraftController {
  constructor(private readonly drafts: SuggestedDraftService) {}

  @Post('purchase-orders')
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @ApiCreatedResponse({ type: SuggestedDraftViewDto })
  @ApiConflictResponse({ description: 'Refresh suggestions or review an open draft' })
  create(@Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: SuggestedDraftDto) {
    return this.drafts.create(organizationId, user.id, input);
  }
}
