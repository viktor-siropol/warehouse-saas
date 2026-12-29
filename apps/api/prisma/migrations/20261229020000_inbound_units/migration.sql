BEGIN;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "packageSnapshot" JSONB;
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_package_check"
CHECK ("packageSnapshot" IS NULL OR (
  jsonb_typeof("packageSnapshot") = 'object'
  AND "packageSnapshot" ?& ARRAY['code','baseCode','wholeOnly','basePerUnit','orderedQuantity','unitCost']
  AND jsonb_typeof("packageSnapshot"->'wholeOnly') = 'boolean'
  AND ("packageSnapshot"->>'code') <> ("packageSnapshot"->>'baseCode')
  AND ("packageSnapshot"->>'basePerUnit')::numeric > 0
  AND ("packageSnapshot"->>'orderedQuantity')::numeric * ("packageSnapshot"->>'basePerUnit')::numeric = "orderedQuantity"
  AND ("packageSnapshot"->>'unitCost')::numeric = "unitCost" * ("packageSnapshot"->>'basePerUnit')::numeric
) IS TRUE);
COMMIT;
