import type {
  SQSBatchResponse,
  SQSEvent,
  SQSHandler,
} from 'aws-lambda';

import {
  SendEmailCommand,
  SESv2Client,
} from '@aws-sdk/client-sesv2';

import {
  parseNotificationEmailMessage,
} from './async-message.js';

const ses =
  new SESv2Client({});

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

async function processEmail(
  body:
    string | undefined,
): Promise<void> {
  const message =
    parseNotificationEmailMessage(
      body,
    );

  const fromEmail =
    requiredEnv(
      'SES_FROM_EMAIL',
    );

  await ses.send(
    new SendEmailCommand({
      FromEmailAddress:
        fromEmail,

      Destination: {
        ToAddresses: [
          message.to,
        ],
      },

      Content: {
        Simple: {
          Subject: {
            Charset:
              'UTF-8',

            Data:
              message.subject,
          },

          Body: {
            Text: {
              Charset:
                'UTF-8',

              Data:
                message.text,
            },
          },
        },
      },
    }),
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
        await processEmail(
          record.body,
        );
      } catch (
        error
      ) {
        console.error(
          `SES email SQS message ${record.messageId} failed`,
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
