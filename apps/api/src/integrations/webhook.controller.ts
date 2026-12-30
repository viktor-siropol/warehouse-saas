import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrganizationMembershipGuard } from '../auth/guards/organization-membership.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import type { AuthenticatedUser } from '../auth/types/auth.type.js';
import { MembershipRole } from '../generated/prisma/client.js';
import { IntegrationKeyQueryDto } from './keys.dto.js';
import { CreatedWebhookDto, CreateWebhookDto, WebhookEventsDto, WebhookPageDto, WebhookStateDto, WebhookViewDto, webhookEvents } from './webhook.dto.js';
import { WebhookService } from './webhook.service.js';

@ApiTags('Webhook subscriptions')
@ApiBearerAuth()
@Controller('organizations/:organizationId/webhooks')
@UseGuards(OrganizationMembershipGuard, RolesGuard)
@Roles(MembershipRole.OWNER)
export class WebhookController {
  constructor(private readonly service: WebhookService) {}

  @Get('event-types')
  @ApiOkResponse({ type: [String] })
  types() { return webhookEvents; }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ type: CreatedWebhookDto })
  create(@Param('organizationId', ParseUUIDPipe) org: string, @CurrentUser() user: AuthenticatedUser,
    @Body() input: CreateWebhookDto) {
    return this.service.create(org, user.id, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: WebhookPageDto })
  list(@Param('organizationId', ParseUUIDPipe) org: string, @Query() query: IntegrationKeyQueryDto) {
    return this.service.list(org, query);
  }

  @Patch(':subscriptionId/state')
  @ApiOkResponse({ type: WebhookViewDto })
  state(@Param('organizationId', ParseUUIDPipe) org: string, @Param('subscriptionId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: WebhookStateDto) {
    return this.service.update(org, user.id, id, { isActive: input.isActive });
  }

  @Patch(':subscriptionId/events')
  @ApiOkResponse({ type: WebhookViewDto })
  events(@Param('organizationId', ParseUUIDPipe) org: string, @Param('subscriptionId', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser, @Body() input: WebhookEventsDto) {
    return this.service.update(org, user.id, id, { eventTypes: input.eventTypes });
  }
}
