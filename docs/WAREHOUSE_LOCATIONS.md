# Warehouse locations and physical order workflow

Create receiving, storage, picking, packing and shipping locations for each
warehouse. Existing inventory stays in the system-managed `__SYSTEM_UNALLOCATED__`
location after migration; move it into a physical storage location when known.
The system location cannot be renamed or disabled. Only empty physical locations
may be deactivated; active warehouses and locations are required for stock writes.
Owner/admin/manager can manage locations and barcode assignments; workers can
perform authorized stock operations. Organization boundaries are enforced by API.

## Stock workflow

- Receive products into RECEIVING, then move available stock into STORAGE.
- Purchase order receipts default to unallocated stock; Step 16 permits a
  specific lot and optional RECEIVING location. Legacy operations still support
  stock without a lot. See [lot workflow](WAREHOUSE_LOTS.md).
- Reserve an order item from a storage bin. Move its reserved allocation through
  PICKING, PACKING and SHIPPING. Ship from the shipping allocation to complete
  fulfillment; intermediate moves do not change warehouse totals.
- Cancellation releases unshipped reservations according to existing sales order
  rules. Unreserved staged stock can be moved back to storage.
- Location stock and warehouse totals are reconciled by database constraints.
  Allocation rows bind physical reserved quantities to individual sales order items.

## Barcode workflow

Use Products > Product barcodes or Warehouse locations > Scan barcode. Assign
codes to an active product, then enter or scan a barcode/decoded QR value and
press Enter. Codes are case-sensitive strings, unique within an organization;
leading zeros are preserved. Keyboard-wedge scanners are supported. Camera
scanning, label printing and courier integration are outside this workflow.
Lot tracking is covered in Step 16; serial tracking is not implemented here. Packing/shipping are warehouse workflow stages, not carrier
booking.

## Deployment

The production workflow requires successful CI for the selected main commit,
the reviewed Prisma tree, unchanged baseline migrations, and an available
encrypted manual snapshot of the production RDS instance created within 24 hours.
Create the snapshot before dispatching the workflow; do not share credentials.

The workflow captures the five currently deployed application Lambda image
digests using the CDK bootstrap lookup role. Phase one updates the migration
runner while pinning all application images, retaining their current application
configuration. It verifies those digests before invoking the runner with the
approved migration fingerprint. The runner applies migrations and checks
migration status. Only then may phase two deploy the new application images.
The final status call is read-only. Readiness and disabled registration are
checked after deployment. The local synth test compares phase configurations;
it does not prove permissions or live AWS deployment success.

If any phase fails, stop and inspect GitHub Actions/CloudWatch. Do not retry a
failed migration blindly or reset/restore production. An RDS snapshot restore
creates a separate instance and may lose changes made after the snapshot; review
recovery explicitly. The Step 16 workflow approves exactly 17 migrations and preserves the 15
previous migrations from commit `1927b0c`. Future schema changes require a new
migration review and approval. Vercel may deploy the frontend before AWS;
new lot routes and existing order pages that fetch lot data can temporarily
fail against the old API. Avoid warehouse operations during the rollout until
both deployments and smoke checks succeed.
