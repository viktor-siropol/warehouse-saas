import { randomUUID } from 'node:crypto';

const correlations = new WeakMap<object, string>();
const methods = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']);

// The public correlation header may contain a caller-chosen value. Keep it out of logs.
export function diagnosticId(request: object): string {
  let id = correlations.get(request);
  if (!id) {
    id = randomUUID();
    correlations.set(request, id);
  }
  return id;
}

export function httpFields(request: { method: string; route?: unknown }) {
  const route = request.route;
  const template = route && typeof route === 'object' && 'path' in route ? route.path : undefined;
  const path = typeof template === 'string' && template.length <= 256 &&
    /^\/(?:[a-z][a-z0-9-]*|:[A-Za-z][A-Za-z0-9]*)(?:\/(?:[a-z][a-z0-9-]*|:[A-Za-z][A-Za-z0-9]*))*\/?$/.test(template)
    ? template : '[unmatched]';
  return { requestId: diagnosticId(request), method: methods.has(request.method) ? request.method : 'OTHER', path };
}

const labels = new Map<number, string>([
  [400, 'Bad Request'], [401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found'],
  [405, 'Method Not Allowed'], [409, 'Conflict'], [413, 'Payload Too Large'],
  [415, 'Unsupported Media Type'], [422, 'Unprocessable Entity'], [429, 'Too Many Requests'],
  [503, 'Service Unavailable'],
]);

// Retain the error envelope and the message array for validation failures.
export function publicFailure(statusCode: number, response: unknown) {
  const label = labels.get(statusCode) ?? (statusCode >= 500 ? 'Internal server error' : 'Request rejected');
  const message = response && typeof response === 'object' && 'message' in response ? response.message : response;
  const fixed = new Set(['Invalid credentials', 'Invalid email or password', 'Authentication required',
    'Insufficient permissions', 'You do not have access to this organization', 'Validation failed (uuid is expected)',
    'Masked contact values cannot be saved', 'Webhook hosts are not configured', 'Webhook signing is not configured']);
  const safe = statusCode < 500 && typeof message === 'string' && fixed.has(message) ? message : label;
  return { statusCode, error: label, message: statusCode === 400 && Array.isArray(message) ? ['Invalid request data'] : safe };
}

export type Summary = { [key: string]: string | boolean | number | string[] | Summary[] };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ids = new Set(['productId','warehouseId','locationId','fromLocationId','toLocationId','lotId','serialId',
  'receiptId','fulfillmentId','salesOrderItemId','purchaseOrderItemId','salesOrderId','purchaseOrderId',
  'stockMovementId','stocktakeId','lineId','supplierId','customerId','dataJobId','movementId','allocationId',
  'sourceWarehouseId','destinationWarehouseId','returnId','productLotId','productSerialId','barcodeId']);
const quantities = new Set(['quantity','enteredQuantity','reservedQuantity','previousQuantity','newQuantity',
  'availableQuantity','orderedQuantity','receivedQuantity','expectedQuantity','countedQuantity','difference',
  'delta','adjustment','reorderPoint','safetyStock','targetStock','basePerUnit']);
const flags = new Set(['isActive','enabled','fefo','wholeOnly','partial','isEnabled']);
const counters = new Set(['count','itemCount','serialCount','lineCount','rowCount','version','previousVersion',
  'processedRows','failedRows','totalRows','createdCount','updatedCount','leadTimeDays','attemptCount']);
const statuses = new Set(['DRAFT','PENDING','SUBMITTED','CONFIRMED','PARTIALLY_RESERVED','RESERVED','PARTIALLY_RECEIVED',
  'RECEIVED','PARTIALLY_FULFILLED','FULFILLED','CANCELLED','IN_PROGRESS','RECONCILED','COMPLETED','FAILED',
  'ACTIVE','RECALLED','AVAILABLE','PICKED','PACKED','STAGED','SHIPPED','ISSUED','DISPOSED','RETURNED']);
const scopes = new Set(['products:read','warehouses:read','inventory:read']);
const events = new Set(['PURCHASE_ORDER.SUBMITTED','PURCHASE_ORDER.RECEIVED','PURCHASE_ORDER.CANCELLED',
  'SALES_ORDER.CONFIRMED','SALES_ORDER.RESERVED','SALES_ORDER.FULFILLED','SALES_ORDER.CANCELLED']);

// Project known fields on writes and on reads of legacy rows. Do not copy arbitrary JSON.
export function auditSummary(value: unknown, depth = 0): Summary {
  const out: Summary = {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return out;
  for (const [k,v] of Object.entries(value)) {
    if (typeof v === 'string') {
      if (ids.has(k) && uuid.test(v)) out[k] = v;
      if (quantities.has(k) && /^-?\d{1,20}(?:\.\d{1,12})?$/.test(v)) out[k] = v;
      if (['status','previousStatus','nextStatus'].includes(k) && statuses.has(v)) out[k] = v;
      if (['prefix','previousPrefix'].includes(k) && /^wh_[a-f0-9]{24}$/.test(v)) out[k] = v;
      if (k === 'expiresAt' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) out[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v) &&
      (quantities.has(k) || (counters.has(k) && Number.isSafeInteger(v) && v >= 0))) out[k] = v;
    else if (typeof v === 'boolean' && flags.has(k)) out[k] = v;
    else if (Array.isArray(v)) {
      if (['items','lots','releasedLots','allocations','lines'].includes(k) && depth < 3) {
        out[k] = v.map(item => auditSummary(item, depth + 1)).filter(item => Object.keys(item).length > 0);
      } else if (['scopes','previousScopes','eventTypes'].includes(k)) {
        const accepted = k === 'eventTypes' ? events : scopes;
        out[k] = v.filter((s): s is string => typeof s === 'string' && accepted.has(s));
      }
    }
  }
  return out;
}

// Internal ledger data is also used by stocktake checks and scoped history endpoints.
// The general audit API must still project every row through auditSummary.
const ledgerIds = new Set(['operationId', 'purchaseReceiptId', 'destinationStockMovementId',
  'fromWarehouseId', 'toWarehouseId', 'shipmentEventId', 'serialReturnId', 'restockLocationId',
  'salesOrderFulfillmentId', 'shipmentId', 'returnId', 'stockMovementId', 'locationId', 'lotId',
  'fromLocationId', 'toLocationId', 'warehouseId']);
const historyReasons = new Set(['PRODUCT_LOT_RECALLED', 'STOCKTAKE_RECONCILED',
  'STOCKTAKE_RECOUNT_REQUESTED', 'STOCKTAKE_CANCELLED']);

export function storedAuditMetadata(action: string, value: unknown) {
  const out: Record<string, Summary[string] | null> = auditSummary(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, field] of Object.entries(value)) {
    if (ledgerIds.has(key) && (field === null || (typeof field === 'string' && uuid.test(field)))) {
      out[key] = field;
    }
    if (action === 'STOCKTAKE_STARTED' && key === 'movementCount' &&
      typeof field === 'number' && Number.isSafeInteger(field) && field >= 0) out[key] = field;
    if (key === 'reason' && historyReasons.has(action) && typeof field === 'string') out[key] = field;
  }
  return out;
}
