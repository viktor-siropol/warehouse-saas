# Lot / batch tracking, expiry, FEFO and recall (Step 16)

## Data model and compatibility

`ProductLot` identifies a batch of a product within one organization, with a
code, optional expiry date and optional recall timestamp. `LotInventory` stores
named batch balances per warehouse, location and product. `SalesLotAllocation`
links named reservations to the existing physical sales allocation and lot stock.
All quantities retain three decimal places. Named inventory is a subset of the
location inventory, not additional stock; the residual is stock without a lot.
Existing inventory remains untracked by lot. No historical batch, expiry or
supplier information is invented. PostgreSQL deferred constraints reconcile
lot, location, warehouse and allocation balances.

The two additive SQL migrations are `20261211140000_add_product_lots` and
`20261215140000_add_sales_lot_allocations`. The previous 15 migrations remain
unchanged. The second migration rejects pre-existing named reservations whose
order allocation cannot be inferred. No business records are rewritten by
these migrations. Do not edit applied migration files.

## User workflow

Open Products > Product lots, select a product and load its lots. Owner, admin
and manager can create a lot with an optional expiry date. The page shows named
stock by warehouse and location. Use its forms for direct receiving, putaway,
issues, adjustments and warehouse transfers. Purchase order receiving supports
an optional existing lot and receiving location per received item. Warehouse
transfers from the lot page arrive in the destination's system unallocated stock;
use putaway to move it to storage. The existing no-lot workflow remains available.

On Sales Orders > Physical location workflow, reserve from a chosen storage
location, select a specific lot or choose Automatic FEFO (first expiry, first
out). Do not combine manual lot selection and FEFO. FEFO uses eligible named
stock from active storage locations, prioritizing the earliest expiry; lots
without expiry sort after dated lots. Existing untracked stock is not converted
into a lot by FEFO. The backend decides eligibility and allocation in a
transaction. Pick, pack, stage and ship the reserved quantities; an optional
lot selector targets a named allocation. Cancellation follows existing order
rules and releases the relevant reservations.

## Recall and traceability

Owner, admin and manager can permanently recall a lot with a reason and explicit
confirmation in the UI. Repeating the request does not replace the original
reason or duplicate the recall event. Recalled lots cannot be received, reserved,
picked, packed, shipped, issued, transferred between warehouses or increased by
adjustment. The backend permits eligible internal putaway, cancellation and
negative adjustments of unreserved stock. Recall does not remove physical stock,
release existing allocations automatically or contact customers. Inspect affected
active reservations and handle them under the existing order rules.

The trace view (owner/admin/manager) reports current stock, allocations and
recorded events, including linked purchase receipts, suppliers, sales fulfillments
and customers. Usable by lot status excludes reserved quantity and is zero when
expired or recalled; it is not a guarantee of available FEFO stock in a specific
warehouse. Expiry is a UTC calendar date; a lot is expired after that date.
Historical events without recorded lot identity cannot be reconstructed. General
inventory totals include recalled stock; use lot status to determine eligibility.

## API

Under `/organizations/:organizationId/products/:productId/lots`:

- `GET /` and `POST /`: list and create lots.
- `GET /:lotId/inventory`: named lot balances.
- `POST /:lotId/recall`: permanent recall with `reason`.
- `GET /:lotId/trace`: trace report.

Existing inventory, purchase order and physical sales order endpoints support
optional lot-related fields. See the generated `docs/openapi.json` for the
actual request and response schemas. API authentication, role checks and
organization isolation remain authoritative. No new runtime dependency was added.

## Verification

The test suites at Step 16 contain 32 unit tests, 38 API integration tests and
5 browser tests. `tests/e2e/lot-workflow.spec.ts` exercises the real web forms
and API from receiving to FEFO shipment and recall; fixture setup uses an
isolated test database. See [testing](TESTING.md) and [deployment](DEPLOYMENT.md).
