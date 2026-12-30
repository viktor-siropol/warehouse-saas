import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUDIT_ACTION, AUDIT_ENTITY_TYPE, createAuditLogData } from '../audit/audit-log.js';
import { approvedWebhookEndpoint, createWebhookSecret } from './webhook.security.js';
import type { CreateWebhookDto, CreatedWebhookDto, WebhookPageDto, WebhookViewDto } from './webhook.dto.js';
import type { IntegrationKeyQueryDto } from './keys.dto.js';

const visible = { id: true, name: true, endpoint: true, eventTypes: true, isActive: true, createdAt: true, updatedAt: true } as const;

@Injectable()
export class WebhookService {
  constructor(private readonly db: PrismaService) {}

  async create(organizationId: string, actorUserId: string, input: CreateWebhookDto): Promise<CreatedWebhookDto> {
    const name = input.name.trim();
    if (!name || Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
      throw new BadRequestException('Invalid subscription name');
    }
    const endpoint = approvedWebhookEndpoint(input.endpoint);
    const id = randomUUID();
    const { signingSecret, signingSecretRef } = createWebhookSecret(organizationId, id);
    const row = await this.db.$transaction(async tx => {
      const sub = await tx.webhookSubscription.create({ data: {
        id, organizationId, name, endpoint, signingSecretRef, eventTypes: input.eventTypes,
      }, select: visible });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, entityType: AUDIT_ENTITY_TYPE.WEBHOOK_SUBSCRIPTION, entityId: id,
        action: AUDIT_ACTION.WEBHOOK_CREATED, metadata: { eventTypes: sub.eventTypes },
      }) });
      return sub;
    });
    return { ...row, signingSecret };
  }

  async list(organizationId: string, query: IntegrationKeyQueryDto): Promise<WebhookPageDto> {
    const { limit = 25, offset = 0 } = query;
    const items = await this.db.webhookSubscription.findMany({ where: { organizationId }, select: visible,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit + 1 });
    return { items: items.slice(0, limit), limit, offset, hasMore: items.length > limit };
  }

  async update(organizationId: string, actorUserId: string, id: string,
    change: { isActive: boolean } | { eventTypes: string[] }): Promise<WebhookViewDto> {
    return this.db.$transaction(async tx => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "WebhookSubscription" WHERE "organizationId" = ${organizationId}::uuid
          AND "id" = ${id}::uuid FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundException('Webhook not found');
      const current = await tx.webhookSubscription.findUniqueOrThrow({ where: { id }, select: visible });
      if ('isActive' in change) {
        if (current.isActive === change.isActive) return current;
        if (change.isActive) approvedWebhookEndpoint(current.endpoint);
      } else if (current.eventTypes.length === change.eventTypes.length &&
        change.eventTypes.every(e => current.eventTypes.includes(e))) return current;
      const row = await tx.webhookSubscription.update({ where: { id }, data: change, select: visible });
      await tx.auditLog.create({ data: createAuditLogData({
        organizationId, actorUserId, entityType: AUDIT_ENTITY_TYPE.WEBHOOK_SUBSCRIPTION, entityId: id,
        action: 'isActive' in change ? AUDIT_ACTION.WEBHOOK_STATE_CHANGED : AUDIT_ACTION.WEBHOOK_EVENTS_CHANGED,
        metadata: { eventTypes: row.eventTypes, isActive: row.isActive },
      }) });
      return row;
    });
  }
}
