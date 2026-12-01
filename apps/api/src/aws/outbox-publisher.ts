import type {
  Handler,
} from 'aws-lambda';

import {
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';

import {
  randomUUID,
} from 'node:crypto';

import {
  OutboxEventStatus,
  Prisma,
} from '../generated/prisma/client.js';

import {
  OUTBOX_EVENT_TYPE,
} from '../outbox/outbox-event.js';

import {
  PrismaService,
} from '../prisma/prisma.service.js';

import {
  getWorkerContext,
} from './worker-context.js';

type ClaimedEvent = {
  id:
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

  attempts:
    number;
};

const publisherId =
  `aws-publisher:${randomUUID()}`;

const sqs =
  new SQSClient({});

function positiveInteger(
  key:
    string,

  fallback:
    number,
): number {
  const raw =
    process.env[
      key
    ];

  if (
    raw ===
    undefined
  ) {
    return fallback;
  }

  const parsed =
    Number(
      raw,
    );

  if (
    !Number.isInteger(
      parsed,
    ) ||
    parsed <=
      0
  ) {
    return fallback;
  }

  return parsed;
}

function requiredEnv(
  key:
    string,
): string {
  const value =
    process.env[
      key
    ]?.trim();

  if (
    !value
  ) {
    throw new Error(
      `${key} is required`,
    );
  }

  return value;
}

async function claimBatch(
  prisma:
    PrismaService,
): Promise<ClaimedEvent[]> {
  const batchSize =
    positiveInteger(
      'OUTBOX_BATCH_SIZE',
      20,
    );

  const maxAttempts =
    positiveInteger(
      'OUTBOX_MAX_ATTEMPTS',
      5,
    );

  const lockTimeoutMs =
    positiveInteger(
      'OUTBOX_LOCK_TIMEOUT_MS',
      60_000,
    );

  const staleBefore =
    new Date(
      Date.now() -
        lockTimeoutMs,
    );

  return prisma.$queryRaw<
    ClaimedEvent[]
  >`
    WITH "candidate" AS (
      SELECT
        "id"

      FROM "OutboxEvent"

      WHERE
        (
          (
            "status" =
              'PENDING'::"OutboxEventStatus"

            AND "availableAt" <=
              NOW()
          )

          OR

          (
            "status" =
              'PROCESSING'::"OutboxEventStatus"

            AND "lockedAt" <=
              ${staleBefore}
          )
        )

        AND "attempts" <
          ${maxAttempts}

      ORDER BY
        "createdAt" ASC,
        "id" ASC

      FOR UPDATE
      SKIP LOCKED

      LIMIT
        ${batchSize}
    )

    UPDATE "OutboxEvent"

    SET
      "status" =
        'PROCESSING'::"OutboxEventStatus",

      "attempts" =
        "OutboxEvent"."attempts" + 1,

      "lockedAt" =
        NOW(),

      "lockedBy" =
        ${publisherId},

      "updatedAt" =
        NOW()

    FROM "candidate"

    WHERE
      "OutboxEvent"."id" =
        "candidate"."id"

    RETURNING
      "OutboxEvent"."id",
      "OutboxEvent"."organizationId",
      "OutboxEvent"."eventType",
      "OutboxEvent"."aggregateType",
      "OutboxEvent"."aggregateId",
      "OutboxEvent"."payload",
      "OutboxEvent"."attempts"
  `;
}

function resolveQueueUrl(
  eventType:
    string,
): string {
  if (
    eventType ===
    OUTBOX_EVENT_TYPE
      .DATA_JOB_REQUESTED
  ) {
    return requiredEnv(
      'DATA_JOB_QUEUE_URL',
    );
  }

  return requiredEnv(
    'OUTBOX_DOMAIN_QUEUE_URL',
  );
}

async function handleFailure(
  prisma:
    PrismaService,

  event:
    ClaimedEvent,

  error:
    unknown,
): Promise<void> {
  const maxAttempts =
    positiveInteger(
      'OUTBOX_MAX_ATTEMPTS',
      5,
    );

  const message =
    error instanceof
      Error
      ? error.message
      : String(
          error,
        );

  const deadLetter =
    event.attempts >=
    maxAttempts;

  const backoffMs =
    Math.min(
      60_000,

      1_000 *
        2 **
          Math.max(
            0,
            event.attempts -
              1,
          ),
    );

  await prisma.outboxEvent.updateMany({
    where: {
      id:
        event.id,

      status:
        OutboxEventStatus
          .PROCESSING,

      lockedBy:
        publisherId,
    },

    data: {
      status:
        deadLetter
          ? OutboxEventStatus
              .DEAD_LETTER
          : OutboxEventStatus
              .PENDING,

      availableAt:
        deadLetter
          ? new Date()
          : new Date(
              Date.now() +
                backoffMs,
            ),

      lockedAt:
        null,

      lockedBy:
        null,

      lastError:
        message.slice(
          0,
          10_000,
        ),
    },
  });
}

async function publishEvent(
  prisma:
    PrismaService,

  event:
    ClaimedEvent,
): Promise<boolean> {
  try {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl:
          resolveQueueUrl(
            event.eventType,
          ),

        MessageBody:
          JSON.stringify({
            outboxEventId:
              event.id,

            organizationId:
              event.organizationId,

            eventType:
              event.eventType,

            aggregateType:
              event.aggregateType,

            aggregateId:
              event.aggregateId,

            payload:
              event.payload,
          }),
      }),
    );

    const result =
      await prisma.outboxEvent.updateMany({
        where: {
          id:
            event.id,

          status:
            OutboxEventStatus
              .PROCESSING,

          lockedBy:
            publisherId,
        },

        data: {
          status:
            OutboxEventStatus
              .PROCESSED,

          processedAt:
            new Date(),

          lockedAt:
            null,

          lockedBy:
            null,

          lastError:
            null,
        },
      });

    return (
      result.count ===
      1
    );
  } catch (
    error
  ) {
    await handleFailure(
      prisma,
      event,
      error,
    );

    console.error(
      `Could not publish outbox event ${event.id}`,
      error,
    );

    return false;
  }
}

export const handler:
  Handler =
  async () => {
    const app =
      await getWorkerContext();

    const prisma =
      app.get(
        PrismaService,
      );

    const events =
      await claimBatch(
        prisma,
      );

    let published =
      0;

    let failed =
      0;

    for (
      const event of
      events
    ) {
      if (
        await publishEvent(
          prisma,
          event,
        )
      ) {
        published +=
          1;
      } else {
        failed +=
          1;
      }
    }

    return {
      claimed:
        events.length,

      published,

      failed,
    };
  };
