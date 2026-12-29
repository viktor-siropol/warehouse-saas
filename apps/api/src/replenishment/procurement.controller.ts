import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { ProcurementPageDto, ProcurementQueryDto } from './procurement.dto.js';
import { ProcurementService } from './procurement.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/procurement-suggestions')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
export class ProcurementController {
  constructor(private readonly service: ProcurementService) {}

  @Get()
  @Roles(MembershipRole.OWNER, MembershipRole.ADMIN, MembershipRole.MANAGER)
  @ApiOkResponse({ type: ProcurementPageDto })
  list(@Param('organizationId', ParseUUIDPipe) organizationId: string, @Query() query: ProcurementQueryDto) {
    return this.service.list(organizationId, query);
  }
}
