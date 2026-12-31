# Warehouse architecture

## Request path

```mermaid
flowchart TD
  Browser[Browser] -->|HTTPS| Web[Next.js on Vercel]
  Web -->|HTTPS| Gateway[API Gateway HTTP API]
  Gateway --> Api[NestJS on Lambda]
  Api -->|Prisma| Db[(Private PostgreSQL)]
  Api --> Secrets[Secrets Manager]
  Api --> Key[AWS KMS]
  Api --> Objects[S3 job files]
  Publisher[Outbox publisher] --> Db
  Publisher --> Queues[SQS]
  Queues --> Jobs[Background workers]
  Jobs --> Db
  Jobs --> Objects
```

The browser uses the web application to start a session. The server keeps the upstream API URL out of the client configuration. The API resolves the caller's organization membership before performing organization-scoped operations. An authenticated identity alone does not grant access to another organization's records.

## Inventory decisions

A warehouse total is useful for availability checks. Operators also need the exact bin, lot and serial identity to pick safely. Movements must keep these views consistent inside a transaction. Competing reservations, partial shipments and returns are covered by integration tests. Physical counts distinguish an uncounted position from a recorded zero.

Lot allocation uses expiry order for eligible inventory. Recalled lots remain traceable. Serial operations track individual units, including their return history. A count discrepancy requires reconciliation before it can change recorded stock.

## Boundaries and trade-offs

Private functions connect to PostgreSQL through security groups. Private endpoints provide access to selected AWS services. Outside integrations require deliberate network and destination controls. An outbound webhook URL passing application validation does not guarantee network reachability.

Asynchronous jobs isolate import and export work from interactive requests. Operators must consider delayed delivery, duplicates and the retention of input files. Contact protection depends on key availability and preserved metadata. Recovery checks must include both application configuration and data.

## Delivery and operations

GitHub Actions runs quality and database integration jobs. The production workflow checks the reviewed migration set and backup before applying migrations and rolling out application code. The web application is deployed separately. A release must correlate the API deployment, web build and tested revision.

- [Database relationships](database-relationships.md)
- [OpenAPI contract](openapi.json)
- [Backup and recovery](backup-recovery.md)
- [Performance and resilience](performance-resilience.md)
