import type {
  SQSBatchResponse,
  SQSEvent,
  SQSHandler,
  SQSRecord,
} from 'aws-lambda';

import {
  AUDIT_ACTION,
  AUDIT_ENTITY_TYPE,
  createAuditLogData,
} from '../audit/audit-log.js';

import {
  DataJobStatus,
} from '../generated/prisma/client.js';

import {
  OUTBOX_EVENT_TYPE,
} from '../outbox/outbox-event.js';

import {
  PrismaService,
} from '../prisma/prisma.service.js';

import {
  DataJobProcessorService,
} from '../data-jobs/data-job-processor.service.js';

import {
  PermanentDataJobError,
} from '../data-jobs/data-job.errors.js';

import {
  parsePublishedOutboxMessage,
} from './async-message.js';

import {
  getWorkerContext,
} from './worker-context.js';

const TERMINAL_STATUSES:
  DataJobStatus[] = [
    DataJobStatus
      .SUCCEEDED,

    DataJobStatus
      .PARTIALLY_SUCCEEDED,

    DataJobStatus
      .FAILED,
  ];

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

async function markTerminalFailure(
  prisma:
    PrismaService,

  job: {
    id:
      string;

    organizationId:
      string;

    createdById:
      string;

    type:
      string;
  },

  lockId:
    string,

  message:
    string,

  prefix:
    string,
): Promise<void> {
  await prisma.$transaction(
    async (
      tx,
    ) => {
      const result =
        await tx.dataJob.updateMany({
          where: {
            id:
              job.id,

            status:
              DataJobStatus
                .PROCESSING,

            lockedBy:
              lockId,
          },

          data: {
            status:
              DataJobStatus
                .FAILED,

            completedAt:
              new Date(),

            inputText:
              null,

            inputObjectKey:
              null,

            lockedAt:
              null,

            lockedBy:
              null,

            lastError:
              `${prefix}${message}`
                .slice(
                  0,
                  10_000,
                ),
          },
        });

      if (
        result.count !==
        1
      ) {
        return;
      }

      await tx.auditLog.create({
        data:
          createAuditLogData({
            organizationId:
              job.organizationId,

            actorUserId:
              job.createdById,

            action:
              AUDIT_ACTION
                .DATA_JOB_FAILED,

            entityType:
              AUDIT_ENTITY_TYPE
                .DATA_JOB,

            entityId:
              job.id,

            metadata: {
              type:
                job.type,

              error:
                message.slice(
                  0,
                  1_000,
                ),
            },
          }),
      });
    },
  );
}

async function processRecord(
  record:
    SQSRecord,
): Promise<void> {
  const message =
    parsePublishedOutboxMessage(
      record.body,
    );

  if (
    message.eventType !==
    OUTBOX_EVENT_TYPE
      .DATA_JOB_REQUESTED
  ) {
    throw new Error(
      `Unexpected DataJob event type: ${message.eventType}`,
    );
  }

  const jobId =
    message.aggregateId;

  if (
    !jobId
  ) {
    throw new Error(
      'DATA_JOB.REQUESTED has no aggregateId',
    );
  }

  const app =
    await getWorkerContext();

  const prisma =
    app.get(
      PrismaService,
    );

  const processor =
    app.get(
      DataJobProcessorService,
    );

  const current =
    await prisma.dataJob.findUnique({
      where: {
        id:
          jobId,
      },

      select: {
        id:
          true,

        organizationId:
          true,

        createdById:
          true,

        type:
          true,

        status:
          true,

        inputFileName:
          true,

        inputText:
          true,

        inputObjectKey:
          true,

        attempts:
          true,

        startedAt:
          true,

        lockedAt:
          true,

        lockedBy:
          true,

        lastError:
          true,
      },
    });

  if (
    !current
  ) {
    /*
     * Resource już nie istnieje.
     * Retry message niczego nie naprawi.
     */
    return;
  }

  if (
    TERMINAL_STATUSES.includes(
      current.status,
    )
  ) {
    /*
     * FAILED z tym markerem oznacza,
     * że chcemy jeszcze pozwolić SQS
     * przenieść message do DLQ.
     */
    if (
      current.status ===
        DataJobStatus
          .FAILED &&
      current.lastError
        ?.startsWith(
          '[SQS_TERMINAL]',
        )
    ) {
      throw new Error(
        current.lastError,
      );
    }

    return;
  }

  const lockId =
    `sqs:${record.messageId}`;

  const lockTimeoutMs =
    positiveInteger(
      'DATA_JOBS_LOCK_TIMEOUT_MS',
      300_000,
    );

  const staleBefore =
    new Date(
      Date.now() -
        lockTimeoutMs,
    );

  const claim =
    await prisma.dataJob.updateMany({
      where: {
        id:
          current.id,

        OR: [
          {
            status:
              DataJobStatus
                .PENDING,
          },

          {
            status:
              DataJobStatus
                .PROCESSING,

            lockedBy:
              lockId,
          },

          {
            status:
              DataJobStatus
                .PROCESSING,

            lockedBy:
              null,
          },

          {
            status:
              DataJobStatus
                .PROCESSING,

            lockedAt: {
              lte:
                staleBefore,
            },
          },
        ],
      },

      data: {
        status:
          DataJobStatus
            .PROCESSING,

        attempts: {
          increment:
            1,
        },

        startedAt:
          current.startedAt ??
          new Date(),

        lockedAt:
          new Date(),

        lockedBy:
          lockId,
      },
    });

  if (
    claim.count !==
    1
  ) {
    /*
     * Inny message właśnie przetwarza
     * ten sam job.
     *
     * Ten message jest duplikatem.
     */
    return;
  }

  const claimed =
    await prisma.dataJob.findUniqueOrThrow({
      where: {
        id:
          current.id,
      },

      select: {
        id:
          true,

        organizationId:
          true,

        createdById:
          true,

        type:
          true,

        inputFileName:
          true,

        inputText:
          true,

        inputObjectKey:
          true,

        attempts:
          true,
      },
    });

  try {
    await processor.process(
      claimed,
    );
  } catch (
    error
  ) {
    const errorMessage =
      error instanceof
        Error
        ? error.message
        : String(
            error,
          );

    if (
      error instanceof
      PermanentDataJobError
    ) {
      await markTerminalFailure(
        prisma,
        claimed,
        lockId,
        errorMessage,
        '[PERMANENT] ',
      );

      /*
       * Permanent validation/business problem
       * nie ma sensu retryować w SQS.
       */
      return;
    }

    const maxAttempts =
      positiveInteger(
        'DATA_JOBS_MAX_ATTEMPTS',
        5,
      );

    if (
      claimed.attempts >=
      maxAttempts
    ) {
      await markTerminalFailure(
        prisma,
        claimed,
        lockId,
        errorMessage,
        '[SQS_TERMINAL] ',
      );

      /*
       * Rzucamy dalej.
       * Message zostanie jeszcze potraktowany
       * jako failure i trafi do DLQ zgodnie
       * z redrive policy.
       */
      throw error;
    }

    await prisma.dataJob.updateMany({
      where: {
        id:
          claimed.id,

        status:
          DataJobStatus
            .PROCESSING,

        lockedBy:
          lockId,
      },

      data: {
        lockedAt:
          null,

        lockedBy:
          null,

        lastError:
          errorMessage.slice(
            0,
            10_000,
          ),
      },
    });

    throw error;
  }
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
          record,
        );
      } catch (
        error
      ) {
        console.error(
          `DataJob SQS message ${record.messageId} failed`,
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
