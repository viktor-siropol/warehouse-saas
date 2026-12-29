BEGIN;
ALTER TABLE "SalesOrderItem" ADD COLUMN "packageSnapshot" JSONB;
ALTER TABLE "SalesOrderItem" ADD CONSTRAINT "SalesOrderItem_package_check"
CHECK ("packageSnapshot" IS NULL OR (
  jsonb_typeof("packageSnapshot") = 'object'
  AND "packageSnapshot" ?& ARRAY['code','baseCode','wholeOnly','basePerUnit','orderedQuantity','unitPrice']
  AND jsonb_typeof("packageSnapshot"->'wholeOnly') = 'boolean'
  AND ("packageSnapshot"->>'code') <> ("packageSnapshot"->>'baseCode')
  AND ("packageSnapshot"->>'basePerUnit')::numeric > 0
  AND ("packageSnapshot"->>'orderedQuantity')::numeric * ("packageSnapshot"->>'basePerUnit')::numeric = "orderedQuantity"
  AND ("packageSnapshot"->>'unitPrice')::numeric = "unitPrice" * ("packageSnapshot"->>'basePerUnit')::numeric
) IS TRUE);
COMMIT;
