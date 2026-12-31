# Warehouse SaaS

Warehouse SaaS tracks stock from receiving to shipment across organizations, warehouses and physical locations. It connects purchasing, lot and serial traceability, reservations, fulfillment, returns and stock reconciliation in a single workflow.

## A short walkthrough

1. Receive a purchase into a receiving location and move it to storage.
2. Reserve an order using an eligible lot, then pick, pack and ship it.
3. Trace the lot from the supplier to the customer and inspect the effect of a recall.
4. Compare a physical count with recorded inventory and review the audit history.

Use synthetic data in a local environment. Public registration is disabled in production.

## Engineering guide

| Area | Implementation |
|---|---|
| Web | Next.js on Vercel |
| API | NestJS, TypeScript, API Gateway and Lambda |
| Storage | PostgreSQL, Prisma and S3 |
| Asynchronous processing | Transactional outbox and SQS workers |
| Delivery | AWS CDK and GitHub Actions |
| Verification | Vitest, real PostgreSQL integration tests and Playwright |

[Architecture](docs/architecture.md) · [Data model](docs/database-relationships.md) · [OpenAPI](docs/openapi.json) · [Recovery](docs/backup-recovery.md) · [Performance](docs/performance-resilience.md) · [Security](SECURITY.md)

## Local demo

The screenshots use fictional data from a disposable PostgreSQL database.

1. Open Products and find PK-100, the packing tape used in the count.
2. Open Warehouses and select Warsaw Central, one of three sites.
3. Start a stocktake for Warsaw Central. Six products have receipts. An empty count still needs attention, while zero records a physical observation.

![Products at Northline Supply](docs/screenshots/01-products.png)

[View warehouses](docs/screenshots/02-warehouses.png) · [View the stocktake](docs/screenshots/03-stocktake.png)

---

# Warehouse SaaS

Warehouse and inventory management platform built as a full-stack portfolio project.

## Tech Stack

### Frontend

- TypeScript
- React
- Next.js
- Tailwind CSS

### Backend

- TypeScript
- Node.js
- NestJS

### Database

- PostgreSQL
- Prisma

### Infrastructure

- Docker
- AWS Lambda
- API Gateway
- Amazon RDS
- Amazon S3
- CloudWatch

## Applications

- `apps/web` - Next.js frontend
- `apps/api` - NestJS backend

## Local development seed

The repository contains deterministic development credentials used only for
local development and automated testing.

### Local accounts

The local seed creates an OWNER and a WORKER. Refer to the development seed source for local sign-in details. Never reuse these accounts or passwords on a deployed system.

The screenshots above are static examples. Visitors do not receive access to the production workspace.
production secrets and must never be used for a deployed environment.

The development seed has several safety guards:

- `DEV_SEED_ENABLED=true` must be explicitly enabled.
- The seed refuses to run when `NODE_ENV=production`.
- The PostgreSQL host must be `localhost`, `127.0.0.1`, or `::1`.
- The database name must be `warehouse_db`.

Run the seed from `apps/api`:

```bash
npx prisma db seed --config prisma7.config.ts
```

## Warehouse workflows

- [Warehouse locations and barcode workflow](docs/WAREHOUSE_LOCATIONS.md)
- [Lot tracking, expiry, FEFO, recall and traceability](docs/WAREHOUSE_LOTS.md)
- [API contracts and automated testing](docs/TESTING.md)
- [Production deployment](docs/DEPLOYMENT.md)
