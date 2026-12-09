import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const doc = JSON.parse(readFileSync(new URL('../../../docs/openapi.json', import.meta.url), 'utf8'));
const expected = [
  [
    "/health/database",
    "get",
    "200",
    "DatabaseHealthResponseDto",
    false,
    false
  ],
  [
    "/health/live",
    "get",
    "200",
    "LivenessResponseDto",
    false,
    false
  ],
  [
    "/health/ready",
    "get",
    "200",
    "ReadinessResponseDto",
    false,
    false
  ],
  [
    "/organizations/{organizationId}/dashboard",
    "get",
    "200",
    "DashboardResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/reports/inventory-by-warehouse",
    "get",
    "200",
    "InventoryWarehouseReportResponseDto",
    true,
    true
  ],
  [
    "/organizations/{organizationId}/reports/movement-summary",
    "get",
    "200",
    "MovementSummaryResponseDto",
    true,
    true
  ],
  [
    "/organizations/{organizationId}/reports/order-status-summary",
    "get",
    "200",
    "OrderStatusSummaryResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/notifications",
    "get",
    "200",
    "NotificationPageResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/notifications/{notificationId}/read",
    "post",
    "201",
    "NotificationRecordResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/notifications/read-all",
    "post",
    "201",
    "NotificationMarkAllResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/audit-logs",
    "get",
    "200",
    "AuditLogPageResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/background-jobs/outbox",
    "get",
    "200",
    "OutboxJobPageResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/background-jobs/outbox/{eventId}",
    "get",
    "200",
    "OutboxJobDetailResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/data-jobs/products/import-template",
    "get",
    "200",
    "ProductImportTemplateResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/data-jobs",
    "get",
    "200",
    "DataJobPageResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/data-jobs/{jobId}",
    "get",
    "200",
    "DataJobDetailResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/data-jobs/products/import",
    "post",
    "201",
    "DataJobImportCreatedResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/data-jobs/products/export",
    "post",
    "201",
    "DataJobCreatedResponseDto",
    false,
    true
  ],
  [
    "/organizations/{organizationId}/operations/health",
    "get",
    "200",
    "OperationsHealthResponseDto",
    false,
    true
  ]
];
const schemas = doc.components?.schemas ?? {};
for (const [path, method, status, name, array, protectedRoute] of expected) {
  const operation = doc.paths[path]?.[method];
  assert.ok(operation, `Missing operation: ${method} ${path}`);
  const schema = operation.responses?.[status]?.content?.['application/json']?.schema;
  assert.ok(schema, `Missing response: ${method} ${path} ${status}`);
  if (array) assert.equal(schema.type, 'array');
  assert.equal((array ? schema.items : schema).$ref, `#/components/schemas/${name}`);
  assert.ok(schemas[name], `Missing ${name}`);
  if (protectedRoute) assert.ok(operation.security?.some(x => Object.hasOwn(x, 'bearer')), `Missing bearer: ${path}`);
  console.log('[PASS]', method.toUpperCase(), path);
}

const fields = {
  "DatabaseHealthResponseDto": {
    "status": "ok",
    "database": "connected",
    "users": "i"
  },
  "LivenessResponseDto": {
    "status": "ok",
    "service": "warehouse-api",
    "uptimeSeconds": "i"
  },
  "ReadinessChecksResponseDto": {
    "database": "up"
  },
  "ReadinessResponseDto": {
    "status": "ok",
    "checks": "ReadinessChecksResponseDto"
  },
  "DashboardCatalogResponseDto": {
    "activeProducts": "i",
    "activeWarehouses": "i"
  },
  "DashboardInventoryResponseDto": {
    "onHand": "s",
    "reserved": "s",
    "available": "s",
    "inventoryPositions": "i",
    "lowStockPositions": "i"
  },
  "DashboardOrdersResponseDto": {
    "openPurchaseOrders": "i",
    "openSalesOrders": "i"
  },
  "DashboardMovementResponseDto": {
    "id": "u",
    "type": "StockMovementType",
    "delta": "s",
    "note": "s?",
    "createdAt": "d",
    "product": "ProductReferenceResponseDto",
    "warehouse": "NamedEntityResponseDto"
  },
  "DashboardAuditResponseDto": {
    "id": "u",
    "action": "s",
    "entityType": "s",
    "entityId": "u?",
    "createdAt": "d",
    "actorUser": "ActorReferenceResponseDto?"
  },
  "DashboardResponseDto": {
    "catalog": "DashboardCatalogResponseDto",
    "inventory": "DashboardInventoryResponseDto",
    "orders": "DashboardOrdersResponseDto",
    "recentMovements": "DashboardMovementResponseDto[]",
    "recentAudit": "DashboardAuditResponseDto[]"
  },
  "InventoryWarehouseReportResponseDto": {
    "warehouseId": "u",
    "warehouseCode": "s",
    "warehouseName": "s",
    "productPositions": "i",
    "lowStockPositions": "i",
    "onHand": "s",
    "reserved": "s",
    "available": "s"
  },
  "MovementSummaryResponseDto": {
    "date": "date",
    "inbound": "s",
    "outbound": "s",
    "movementCount": "i"
  },
  "PurchaseStatusCountResponseDto": {
    "status": "PurchaseOrderStatus",
    "count": "i"
  },
  "SalesStatusCountResponseDto": {
    "status": "SalesOrderStatus",
    "count": "i"
  },
  "OrderStatusSummaryResponseDto": {
    "purchaseOrders": "PurchaseStatusCountResponseDto[]",
    "salesOrders": "SalesStatusCountResponseDto[]"
  },
  "AuditLogResponseDto": {
    "id": "u",
    "action": "s",
    "entityType": "s",
    "entityId": "u?",
    "createdAt": "d",
    "actorUser": "ActorReferenceResponseDto?",
    "metadata": "json"
  },
  "AuditLogPageResponseDto": {
    "items": "AuditLogResponseDto[]",
    "nextCursor": "u?"
  },
  "NotificationEventResponseDto": {
    "eventType": "s",
    "aggregateType": "s",
    "aggregateId": "u?"
  },
  "NotificationRecordResponseDto": {
    "id": "u",
    "kind": "NotificationKind",
    "title": "s",
    "message": "s",
    "readAt": "d?",
    "createdAt": "d",
    "outboxEventId": "u"
  },
  "NotificationItemResponseDto": {
    "id": "u",
    "kind": "NotificationKind",
    "title": "s",
    "message": "s",
    "readAt": "d?",
    "createdAt": "d",
    "outboxEventId": "u",
    "outboxEvent": "NotificationEventResponseDto"
  },
  "NotificationPageResponseDto": {
    "items": "NotificationItemResponseDto[]",
    "unreadCount": "i",
    "nextCursor": "u?"
  },
  "NotificationMarkAllResponseDto": {
    "updatedCount": "i"
  },
  "OutboxJobResponseDto": {
    "id": "u",
    "eventType": "s",
    "aggregateType": "s",
    "aggregateId": "u?",
    "status": "OutboxEventStatus",
    "attempts": "i",
    "availableAt": "d",
    "lockedAt": "d?",
    "lockedBy": "s?",
    "processedAt": "d?",
    "lastError": "s?",
    "createdAt": "d",
    "updatedAt": "d"
  },
  "OutboxJobDetailResponseDto": {
    "id": "u",
    "eventType": "s",
    "aggregateType": "s",
    "aggregateId": "u?",
    "status": "OutboxEventStatus",
    "attempts": "i",
    "availableAt": "d",
    "lockedAt": "d?",
    "lockedBy": "s?",
    "processedAt": "d?",
    "lastError": "s?",
    "createdAt": "d",
    "updatedAt": "d",
    "payload": "json"
  },
  "OutboxStatusCountResponseDto": {
    "status": "OutboxEventStatus",
    "count": "i"
  },
  "OutboxJobPageResponseDto": {
    "items": "OutboxJobResponseDto[]",
    "statusCounts": "OutboxStatusCountResponseDto[]",
    "nextCursor": "u?"
  },
  "DataJobCreatedResponseDto": {
    "id": "u",
    "type": "DataJobType",
    "status": "DataJobStatus",
    "createdAt": "d"
  },
  "DataJobImportCreatedResponseDto": {
    "id": "u",
    "type": "DataJobType",
    "status": "DataJobStatus",
    "createdAt": "d",
    "inputFileName": "s?"
  },
  "DataJobCountResponseDto": {
    "errors": "i"
  },
  "DataJobListItemResponseDto": {
    "id": "u",
    "type": "DataJobType",
    "status": "DataJobStatus",
    "createdAt": "d",
    "inputFileName": "s?",
    "outputFileName": "s?",
    "totalRows": "i",
    "processedRows": "i",
    "successfulRows": "i",
    "failedRows": "i",
    "attempts": "i",
    "startedAt": "d?",
    "completedAt": "d?",
    "lastError": "s?",
    "updatedAt": "d",
    "createdBy": "ActorReferenceResponseDto",
    "_count": "DataJobCountResponseDto"
  },
  "DataJobErrorResponseDto": {
    "id": "u",
    "rowNumber": "i",
    "code": "s",
    "message": "s",
    "rowData": "json",
    "createdAt": "d"
  },
  "DataJobDetailResponseDto": {
    "id": "u",
    "type": "DataJobType",
    "status": "DataJobStatus",
    "createdAt": "d",
    "inputFileName": "s?",
    "outputFileName": "s?",
    "totalRows": "i",
    "processedRows": "i",
    "successfulRows": "i",
    "failedRows": "i",
    "attempts": "i",
    "startedAt": "d?",
    "completedAt": "d?",
    "lastError": "s?",
    "updatedAt": "d",
    "createdBy": "ActorReferenceResponseDto",
    "outputText": "s?",
    "errors": "DataJobErrorResponseDto[]"
  },
  "DataJobPageResponseDto": {
    "items": "DataJobListItemResponseDto[]",
    "nextCursor": "u?"
  },
  "ProductImportTemplateResponseDto": {
    "fileName": "s",
    "csv": "s"
  },
  "OperationsOutboxCountsResponseDto": {
    "PENDING": "i",
    "PROCESSING": "i",
    "PROCESSED": "i",
    "DEAD_LETTER": "i"
  },
  "OperationsDataJobCountsResponseDto": {
    "PENDING": "i",
    "PROCESSING": "i",
    "SUCCEEDED": "i",
    "PARTIALLY_SUCCEEDED": "i",
    "FAILED": "i"
  },
  "OperationsOutboxResponseDto": {
    "counts": "OperationsOutboxCountsResponseDto",
    "staleProcessing": "i",
    "oldestPendingAgeSeconds": "i?"
  },
  "OperationsDataJobsResponseDto": {
    "counts": "OperationsDataJobCountsResponseDto",
    "staleProcessing": "i",
    "oldestPendingAgeSeconds": "i?"
  },
  "OperationsHealthResponseDto": {
    "status": "healthstatus",
    "generatedAt": "d",
    "warnings": "s[]",
    "outbox": "OperationsOutboxResponseDto",
    "dataJobs": "OperationsDataJobsResponseDto"
  }
};
for (const [name, properties] of Object.entries(fields)) {
  const schema = schemas[name];
  assert.ok(schema, `Missing schema ${name}`);
  for (const [field, kind] of Object.entries(properties)) {
    const property = schema.properties?.[field];
    assert.ok(property, `${name}.${field} missing`);
    assert.ok(schema.required?.includes(field), `${name}.${field} not required`);
    if (kind.endsWith('?')) assert.equal(property.nullable, true, `${name}.${field} nullable`);
    if (kind === 'json') {
      assert.ok(property.anyOf?.length >= 5, `${name}.${field} must allow arbitrary JSON`);
      assert.ok(!property.type, `${name}.${field} has an extra type restriction`);
    }
  }
}

const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
let operations = 0;
const ids = new Set();
const missing = [];
for (const [path, item] of Object.entries(doc.paths)) {
  for (const method of methods) {
    const operation = item[method];
    if (!operation) continue;
    operations++;
    assert.ok(operation.operationId, `No operationId ${method} ${path}`);
    assert.ok(!ids.has(operation.operationId), `Duplicate operationId ${operation.operationId}`);
    ids.add(operation.operationId);
    const success = Object.entries(operation.responses ?? {}).filter(([code]) => /^2[0-9][0-9]$/.test(code));
    if (!success.length || !success.every(([code, response]) =>
      code === '204' || Object.values(response.content ?? {}).some(c => c.schema))) {
      missing.push(`${method.toUpperCase()} ${path}`);
    }
    if (path.startsWith('/organizations/')) {
      assert.ok(operation.security?.some(x => Object.hasOwn(x, 'bearer')), `Missing bearer: ${method} ${path}`);
    }
  }
}
assert.deepEqual(missing, [], 'Success responses missing schemas');
assert.ok(operations >= 61, 'Previously documented operations missing');
console.log('Operations:', operations);
console.log('Schemas:', Object.keys(schemas).length);
console.log('ALL OPENAPI SUCCESS RESPONSES DOCUMENTED');
