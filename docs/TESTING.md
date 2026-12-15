# API contracts and automated testing

## OpenAPI contract

NestJS DTOs and controller response decorators are the source of the OpenAPI 3.0
contract. `npm run openapi:generate` builds the API, writes `docs/openapi.json`,
and generates `apps/web/src/generated/openapi.d.ts`. Commit both generated files
with their source changes. Do not edit the generated files by hand.

Run `npm run openapi:check` to compare generated files with source and verify
success-response schemas, unique operation IDs and bearer metadata for
organization routes. The check verifies the documented contract, not every
runtime payload or error response. Swagger UI is not exposed on production AWS.

## Local integration tests

Use only the dedicated local PostgreSQL container, not the development or
production database. Create it once if it does not exist:

```bash
docker run -d --name warehouse-step14-e2e \
  -e POSTGRES_USER=warehouse_e2e \
  -e POSTGRES_PASSWORD=warehouse_e2e_local_only \
  -e POSTGRES_DB=warehouse_e2e \
  -p 127.0.0.1:55432:5432 postgres:17
```

If it exists, use `docker start warehouse-step14-e2e`. Check
`docker port warehouse-step14-e2e 5432/tcp` returns `127.0.0.1:55432`, then
`docker exec warehouse-step14-e2e pg_isready -U warehouse_e2e -d warehouse_e2e`.
Wait until it accepts connections. The credentials below are local test
fixtures, not production credentials.

```bash
(
  set -e
  export DATABASE_URL='postgresql://warehouse_e2e:warehouse_e2e_local_only@127.0.0.1:55432/warehouse_e2e'
  (cd apps/api && npx --no-install prisma migrate deploy --config prisma7.config.ts)
  npm run build --workspace=api
  npm run test --workspace=api
  npm run test:e2e --workspace=api -- test/step14.e2e-spec.ts
  npm run test:e2e:browser
)
```

Install Chromium once with `npx --no-install playwright install chromium`.
On CI/Linux the workflow installs Chromium with its OS dependencies.
The browser tests start the API on port 3311 and Next.js on port 3310.
The test configurations guard the database URL, disable background workers,
use local storage and generate synthetic accounts. Existing records in the
test database are retained between runs; no production login is needed.
Do not use the test registration settings on deployed infrastructure.

API E2E covers auth, validation, organization isolation, products, inventory,
purchase orders and sales orders. Browser E2E covers protected routes,
registration and retrying an invalid login before opening products.
Step 15 adds locations, barcode ownership and lookup, decimal location balances,
receiving/putaway, physical sales allocations, picking/packing/shipping,
partial shipments, cancellation, concurrent stock operations and safe location
activation/deactivation. The fourth browser test covers the full physical
workflow, including barcode lookup with Enter. Step 16 adds lot inventory, expiry, lot-aware receipts/adjustments/issues/transfers,
FEFO and specific-lot reservation, physical lot allocations, recall, and supplier
and customer traceability. The fifth browser test covers the lot workflow from
creation and receiving through FEFO shipment and recall. The expected suites
contain 32 unit tests, 38 API E2E tests and 5 browser E2E tests (75 total).
The CI workflow runs contract checks and the tests against its dedicated
`warehouse_ci` database. Local success does not prove CI success.

## Diagnostics

Playwright outputs are ignored by Git (`test-results/`, `playwright-report/`,
`playwright/.cache/`). Inspect traces locally; they may contain test session
tokens or form data. The local Step 14 verifier is also ignored by Git.
Never commit private environment files, diagnostic logs, or temporary installers.
