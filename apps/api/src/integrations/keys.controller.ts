import { Body, Controller, Get, Header, HttpCode, Param, Patch, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { ChangeIntegrationScopesDto, RotateIntegrationKeyDto, IntegrationKeyViewDto, CreateIntegrationKeyDto, CreatedIntegrationKeyDto, IntegrationKeyPageDto, IntegrationKeyQueryDto } from './keys.dto.js';
import { IntegrationKeysService } from './keys.service.js';

@ApiBearerAuth()
@Controller('organizations/:organizationId/api-keys')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
@Roles(MembershipRole.OWNER)
export class IntegrationKeysController {
  constructor(private readonly keys: IntegrationKeysService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: CreatedIntegrationKeyDto })
  create(@Param('organizationId', ParseUUIDPipe) org: string, @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateIntegrationKeyDto) {
    return this.keys.create(org, user.id, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: IntegrationKeyPageDto })
  list(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: IntegrationKeyQueryDto) {
    return this.keys.list(org, query);
  }

  @Post(':keyId/rotate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: CreatedIntegrationKeyDto })
  @ApiConflictResponse({ description: 'Stale, revoked or expired key' })
  rotate(@Param('organizationId', ParseUUIDPipe) org: string, @Param('keyId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: RotateIntegrationKeyDto) {
    return this.keys.rotate(org, id, user.id, input);
  }

  @Patch(':keyId/scopes')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: IntegrationKeyViewDto })
  @ApiConflictResponse({ description: 'Stale, revoked or expired key' })
  scopes(@Param('organizationId', ParseUUIDPipe) org: string, @Param('keyId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: ChangeIntegrationScopesDto) {
    return this.keys.changeScopes(org, id, user.id, input);
  }

  @Post(':keyId/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: IntegrationKeyViewDto })
  revoke(@Param('organizationId', ParseUUIDPipe) org: string, @Param('keyId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser) {
    return this.keys.revoke(org, id, user.id);
  }
}
