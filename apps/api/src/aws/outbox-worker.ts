import type {
  SQSBatchResponse,
  SQSEvent,
  SQSHandler,
} from 'aws-lambda';

import {
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';

import {
  OutboxEventProcessorService,
} from '../outbox/outbox-event-processor.service.js';

import {
  PrismaService,
} from '../prisma/prisma.service.js';

import {
  parsePublishedOutboxMessage,
} from './async-message.js';

import {
  getWorkerContext,
} from './worker-context.js';

const sqs =
  new SQSClient({});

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

async function queueNotificationEmails(
  prisma:
    PrismaService,

  outboxEventId:
    string,
): Promise<void> {
  const queueUrl =
    requiredEnv(
      'EMAIL_QUEUE_URL',
    );

  const notifications =
    await prisma.notification.findMany({
      where: {
        outboxEventId,

        emailQueuedAt:
          null,
      },

      select: {
        id:
          true,

        title:
          true,

        message:
          true,

        recipientUser: {
          select: {
            email:
              true,
          },
        },
      },
    });

  for (
    const notification of
    notifications
  ) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl:
          queueUrl,

        MessageBody:
          JSON.stringify({
            notificationId:
              notification.id,

            outboxEventId,

            to:
              notification
                .recipientUser
                .email,

            subject:
              notification.title,

            text:
              notification.message,
          }),
      }),
    );

    await prisma.notification.updateMany({
      where: {
        id:
          notification.id,

        emailQueuedAt:
          null,
      },

      data: {
        emailQueuedAt:
          new Date(),
      },
    });
  }
}

async function processRecord(
  body:
    string | undefined,
): Promise<void> {
  const message =
    parsePublishedOutboxMessage(
      body,
    );

  const app =
    await getWorkerContext();

  const prisma =
    app.get(
      PrismaService,
    );

  const processor =
    app.get(
      OutboxEventProcessorService,
    );

  /*
   * Existing processor z Kroku 8
   * pozostaje single source of truth
   * dla mapowania event → Notification.
   */
  await processor.process({
    id:
      message.outboxEventId,

    organizationId:
      message.organizationId,

    eventType:
      message.eventType,

    aggregateType:
      message.aggregateType,

    aggregateId:
      message.aggregateId,

    payload:
      message.payload,

    attempts:
      1,
  });

  await queueNotificationEmails(
    prisma,
    message.outboxEventId,
  );
}

export const handler:
  SQSHandler =
  async (
    event:
      SQSEvent,
  ): Promise<SQSBatchResponse> => {
    const batchItemFailures:
      SQSBatchResponse['batchItemFailures'] =
      [];

    for (
      const record of
      event.Records
    ) {
      try {
        await processRecord(
          record.body,
        );
      } catch (
        error
      ) {
        console.error(
          `Outbox SQS message ${record.messageId} failed`,
          error,
        );

        batchItemFailures.push({
          itemIdentifier:
            record.messageId,
        });
      }
    }

    return {
      batchItemFailures,
    };
  };
