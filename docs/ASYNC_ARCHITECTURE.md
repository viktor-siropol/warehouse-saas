# AWS asynchronous architecture

Warehouse production uses AWS-managed asynchronous infrastructure.

## Transactional outbox

Business transactions write `OutboxEvent` records in the same PostgreSQL
transaction as the business state change.

The production API never sends domain events directly to SQS from the
business transaction.

EventBridge Scheduler invokes the Outbox Publisher Lambda every minute.

The publisher:

1. claims pending `OutboxEvent` records using PostgreSQL locking,
2. publishes the event to the appropriate SQS queue,
3. marks the outbox record as processed after SQS accepted the message,
4. retries failed publication with bounded exponential backoff,
5. moves permanently unpublishable records to the database
   `DEAD_LETTER` state.

## Domain event queue

Purchase-order and sales-order events are published to the domain Outbox SQS
queue.

The domain worker creates idempotent in-app notifications using the
`OutboxEvent` identifier.

Notification email delivery is decoupled again through the Email SQS queue.

## Data jobs

Product import/export jobs use a separate SQS queue because they can take
significantly longer than notification processing.

Production CSV contents are stored in a private S3 bucket.

PostgreSQL stores DataJob state, counters, errors, filenames, and S3 object
keys instead of large CSV payloads.

Local development may continue using database text storage.

## S3 security

The DataJob bucket:

- blocks all public access,
- requires TLS,
- uses server-side encryption,
- is retained if the CloudFormation stack is removed,
- expires temporary DataJob objects after 30 days.

Private Lambdas reach S3 through a VPC Gateway Endpoint.

## SQS

All source queues:

- use server-side encryption,
- require TLS,
- have a dedicated DLQ,
- use bounded receive counts,
- use visibility timeouts sized for Lambda execution,
- use partial batch failure reporting.

## SES

Transactional notification emails are sent asynchronously through Amazon SES.

The email worker does not run inside the application VPC because it does not
require database access.

The production SES sender identity is:

```text
viktor.siropol.w@gmail.com
```

The identity must be verified before sending.

If the AWS account remains in the SES sandbox, recipient addresses must also
be verified.

## Local development

Local development keeps the existing timer-based workers:

```text
ASYNC_TRANSPORT=local
OUTBOX_WORKER_ENABLED=true
DATA_JOBS_WORKER_ENABLED=true
DATA_JOBS_STORAGE_DRIVER=database
```

## Production

Production uses:

```text
ASYNC_TRANSPORT=aws
OUTBOX_WORKER_ENABLED=false
DATA_JOBS_WORKER_ENABLED=false
DATA_JOBS_STORAGE_DRIVER=s3
```

The timer workers must remain disabled inside request-driven Lambda
functions.

## First deployment of Step 13

Deploy with the previous API image pinned by digest and with the scheduler and
SQS event source mappings disabled. Apply the additive production migration
before replacing the API image or enabling asynchronous processing. Verify the
SES identity before enabling email processing. Subsequent deployments use the
current API image and enabled async sources by default.

The SQS interface endpoint has an ongoing hourly cost per Availability Zone.
The account concurrency limit is shared; no reserved concurrency is configured.
SQS event source mappings cap concurrency at two per queue.
