import type {
  Prisma,
} from '../generated/prisma/client.js';

export type PublishedOutboxMessage = {
  outboxEventId:
    string;

  organizationId:
    string;

  eventType:
    string;

  aggregateType:
    string;

  aggregateId:
    string | null;

  payload:
    Prisma.JsonValue;
};

export type NotificationEmailMessage = {
  notificationId:
    string;

  outboxEventId:
    string;

  to:
    string;

  subject:
    string;

  text:
    string;
};

function parseBody(
  rawBody:
    string | undefined,

  label:
    string,
): unknown {
  if (
    !rawBody
  ) {
    throw new Error(
      `${label} message body is empty`,
    );
  }

  try {
    return JSON.parse(
      rawBody,
    ) as unknown;
  } catch {
    throw new Error(
      `${label} message body is not valid JSON`,
    );
  }
}

export function parsePublishedOutboxMessage(
  rawBody:
    string | undefined,
): PublishedOutboxMessage {
  const value =
    parseBody(
      rawBody,
      'Outbox',
    );

  if (
    typeof value !==
      'object' ||
    value ===
      null
  ) {
    throw new Error(
      'Outbox message must be an object',
    );
  }

  const message =
    value as Partial<PublishedOutboxMessage>;

  if (
    typeof message.outboxEventId !==
      'string' ||
    typeof message.organizationId !==
      'string' ||
    typeof message.eventType !==
      'string' ||
    typeof message.aggregateType !==
      'string'
  ) {
    throw new Error(
      'Outbox message is missing required fields',
    );
  }

  return {
    outboxEventId:
      message.outboxEventId,

    organizationId:
      message.organizationId,

    eventType:
      message.eventType,

    aggregateType:
      message.aggregateType,

    aggregateId:
      typeof message.aggregateId ===
        'string'
        ? message.aggregateId
        : null,

    payload:
      message.payload ??
      null,
  };
}

export function parseNotificationEmailMessage(
  rawBody:
    string | undefined,
): NotificationEmailMessage {
  const value =
    parseBody(
      rawBody,
      'Email',
    );

  if (
    typeof value !==
      'object' ||
    value ===
      null
  ) {
    throw new Error(
      'Email message must be an object',
    );
  }

  const message =
    value as Partial<NotificationEmailMessage>;

  if (
    typeof message.notificationId !==
      'string' ||
    typeof message.outboxEventId !==
      'string' ||
    typeof message.to !==
      'string' ||
    typeof message.subject !==
      'string' ||
    typeof message.text !==
      'string'
  ) {
    throw new Error(
      'Email message is missing required fields',
    );
  }

  return {
    notificationId:
      message.notificationId,

    outboxEventId:
      message.outboxEventId,

    to:
      message.to,

    subject:
      message.subject,

    text:
      message.text,
  };
}
