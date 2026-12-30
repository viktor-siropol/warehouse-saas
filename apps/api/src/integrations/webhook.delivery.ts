import type { PrismaService } from '../prisma/prisma.service.js';
import { webhookEvents } from './webhook.dto.js';
import { approvedWebhookEndpoint, signWebhook } from './webhook.security.js';
import { DestinationRejected, sendWebhook, type WebhookPost } from './webhook.transport.js';

const maxAttempts = 5;

// Both the local processor and the SQS publisher call this only after their work succeeds.
export function completeOutbox(db: PrismaService, id: string, worker: string) {
  return db.$transaction(async tx => {
    const result = await tx.outboxEvent.updateMany({
      where: { id, status: 'PROCESSING', lockedBy: worker },
      data: { status: 'PROCESSED', processedAt: new Date(), lockedAt: null, lockedBy: null, lastError: null },
    });
    if (!result.count) return result;
    const event = await tx.outboxEvent.findUniqueOrThrow({ where: { id }, select: {
      id: true, organizationId: true, eventType: true, aggregateType: true, aggregateId: true, createdAt: true,
    } });
    if (!webhookEvents.some(t => t === event.eventType)) return result;
    const subs = await tx.webhookSubscription.findMany({
      where: { organizationId: event.organizationId, isActive: true, eventTypes: { has: event.eventType },
        createdAt: { lte: event.createdAt } }, select: { id: true },
    });
    // Do not export the internal event payload or any customer details.
    const payload = { version: 1, eventId: event.id, eventType: event.eventType,
      organizationId: event.organizationId, aggregateType: event.aggregateType,
      aggregateId: event.aggregateId, occurredAt: event.createdAt.toISOString() };
    if (subs.length) await tx.webhookDelivery.createMany({
      data: subs.map(sub => ({ subscriptionId: sub.id, organizationId: event.organizationId,
        eventId: event.id, eventType: event.eventType, payload })), skipDuplicates: true,
    });
    return result;
  });
}

async function claim(db: PrismaService, onlyId: string | null) {
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "WebhookDelivery"
      WHERE (${onlyId}::uuid IS NULL OR "id" = ${onlyId}::uuid)
      AND (("status" IN ('PENDING','RETRY') AND "nextAttemptAt" <= CURRENT_TIMESTAMP)
        OR ("status" = 'PROCESSING' AND "lockedUntil" <= CURRENT_TIMESTAMP))
      ORDER BY "nextAttemptAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED
    `;
    if (!rows.length) return null;
    const id = rows[0].id;
    const d = await tx.webhookDelivery.findUniqueOrThrow({ where: { id }, include: { subscription: true } });
    if (d.status === 'PROCESSING') {
      await tx.webhookAttempt.updateMany({ where: { deliveryId: id, attemptNo: d.attemptCount, errorCode: 'IN_PROGRESS' },
        data: { errorCode: 'LEASE_EXPIRED' } });
    }
    const sub = d.subscription;
    const inactive = !sub.isActive || !sub.eventTypes.includes(d.eventType);
    if (inactive || d.attemptCount >= maxAttempts) {
      await tx.webhookDelivery.update({ where: { id }, data: { status: inactive ? 'CANCELLED' : 'FAILED', lockedUntil: null } });
      return null;
    }
    const attemptNo = d.attemptCount + 1;
    await tx.webhookDelivery.update({ where: { id }, data: {
      status: 'PROCESSING', lockedUntil: new Date(Date.now() + 60000), attemptCount: attemptNo,
    } });
    await tx.webhookAttempt.create({ data: {
      deliveryId: id, organizationId: d.organizationId, attemptNo, durationMs: 0, errorCode: 'IN_PROGRESS',
    } });
    return { d, attemptNo };
  });
}

// Network operations run outside transactions. Attempt numbers fence off stale workers.
export async function deliverOne(db: PrismaService, post: WebhookPost, onlyId: string | null = null) {
  const job = await claim(db, onlyId);
  if (!job) return 'IDLE';
  const { d, attemptNo } = job;
  const started = Date.now();
  let httpStatus: number | null = null;
  let errorCode: string | null = 'CONFIGURATION';
  let retryable = false;
  try {
    const endpoint = approvedWebhookEndpoint(d.subscription.endpoint);
    const body = Buffer.from(JSON.stringify(d.payload));
    const headers = { ...signWebhook(d.subscription, d.id, body), 'Idempotency-Key': d.id };
    try {
      httpStatus = await post(endpoint, body, headers);
      errorCode = httpStatus >= 200 && httpStatus < 300 ? null : 'HTTP_' + httpStatus;
      retryable = [408, 425, 429].includes(httpStatus) || httpStatus >= 500;
    } catch (e) {
      retryable = !(e instanceof DestinationRejected);
      errorCode = retryable ? 'TRANSPORT' : 'BLOCKED';
    }
  } catch {
    errorCode = 'CONFIGURATION';
  }
  const status = !errorCode ? 'DELIVERED' : retryable && attemptNo < maxAttempts ? 'RETRY' : 'FAILED';
  return db.$transaction(async tx => {
    const now = new Date();
    const result = await tx.webhookDelivery.updateMany({
      where: { id: d.id, status: 'PROCESSING', attemptCount: attemptNo },
      data: { status, lockedUntil: null, deliveredAt: status === 'DELIVERED' ? now : null,
        nextAttemptAt: status === 'RETRY' ? new Date(now.getTime() + 30000 * 2 ** (attemptNo - 1)) : now },
    });
    if (result.count !== 1) return 'STALE';
    await tx.webhookAttempt.update({
      where: { deliveryId_attemptNo: { deliveryId: d.id, attemptNo } },
      data: { httpStatus, errorCode, durationMs: Math.max(0, Date.now() - started) },
    });
    return status;
  });
}

export async function pollWebhooks(db: PrismaService) {
  if (process.env.WEBHOOK_DELIVERY_ENABLED !== 'true' || process.env.NODE_ENV === 'test') return;
  if (!process.env.WEBHOOK_ALLOWED_HOSTS?.trim() || !/^[a-f0-9]{64}$/i.test(process.env.WEBHOOK_SIGNING_KEY_V1 ?? '')) {
    console.error('Webhook delivery disabled: missing configuration');
    return;
  }
  try { await deliverOne(db, sendWebhook); }
  catch { console.error('Webhook delivery iteration failed'); }
}
