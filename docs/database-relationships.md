# Database relationships

Generated from PostgreSQL foreign keys after applying all 25 migrations to an empty database. Arrows point from the referencing table to the referenced table. The diagrams show selected relationships. The table lists every foreign key in the public application schema.

## Access

```mermaid
flowchart TD
  t36["User"]
  t9["Membership"]
  t11["Organization"]
  t23["RefreshSession"]
  t0["AuditLog"]
  t5["IntegrationApiKey"]
  t0 --> t36
  t0 --> t11
  t5 --> t11
  t9 --> t11
  t9 --> t36
  t23 --> t36
```

## Stock

```mermaid
flowchart TD
  t37["Warehouse"]
  t13["Product"]
  t6["Inventory"]
  t38["WarehouseLocation"]
  t7["LocationInventory"]
  t15["ProductLot"]
  t8["LotInventory"]
  t17["ProductSerial"]
  t6 --> t13
  t6 --> t37
  t7 --> t38
  t7 --> t6
  t8 --> t15
  t8 --> t7
  t15 --> t13
  t17 --> t7
  t17 --> t15
  t17 --> t8
  t17 --> t13
  t17 --> t37
  t38 --> t37
```

## Fulfillment

```mermaid
flowchart TD
  t29["SalesOrder"]
  t30["SalesOrderItem"]
  t2["Customer"]
  t25["SalesFulfillment"]
  t26["SalesFulfillmentItem"]
  t31["SerialReturn"]
  t25 --> t29
  t26 --> t25
  t26 --> t30
  t29 --> t2
  t30 --> t29
```

## Procurement

```mermaid
flowchart TD
  t35["Supplier"]
  t19["PurchaseOrder"]
  t20["PurchaseOrderItem"]
  t21["PurchaseReceipt"]
  t22["PurchaseReceiptItem"]
  t13["Product"]
  t24["ReplenishmentPolicy"]
  t19 --> t35
  t20 --> t13
  t20 --> t19
  t21 --> t19
  t22 --> t20
  t22 --> t21
  t24 --> t13
```

## Stocktakes

```mermaid
flowchart TD
  t33["Stocktake"]
  t34["StocktakeLine"]
  t6["Inventory"]
  t13["Product"]
  t38["WarehouseLocation"]
  t15["ProductLot"]
  t17["ProductSerial"]
  t6 --> t13
  t15 --> t13
  t17 --> t15
  t17 --> t13
  t34 --> t38
  t34 --> t15
  t34 --> t13
  t34 --> t17
  t34 --> t33
```

## Foreign keys

| Child | Columns | Parent | Constraint |
|---|---|---|---|
| AuditLog | actorUserId | User | AuditLog_actorUserId_fkey |
| AuditLog | organizationId | Organization | AuditLog_organizationId_fkey |
| Category | organizationId | Organization | Category_organizationId_fkey |
| Customer | organizationId | Organization | Customer_organizationId_fkey |
| DataJob | createdById | User | DataJob_createdById_fkey |
| DataJob | organizationId | Organization | DataJob_organizationId_fkey |
| DataJobError | dataJobId | DataJob | DataJobError_dataJobId_fkey |
| IntegrationApiKey | organizationId | Organization | IntegrationApiKey_organizationId_fkey |
| Inventory | productId | Product | Inventory_productId_fkey |
| Inventory | warehouseId | Warehouse | Inventory_warehouseId_fkey |
| LocationInventory | warehouseId, locationId | WarehouseLocation | LocationInventory_warehouseId_locationId_fkey |
| LocationInventory | warehouseId, productId | Inventory | LocationInventory_warehouseId_productId_fkey |
| LotInventory | productId, lotId | ProductLot | LotInventory_productId_lotId_fkey |
| LotInventory | warehouseId, locationId, productId | LocationInventory | LotInventory_warehouseId_locationId_productId_fkey |
| Membership | organizationId | Organization | Membership_organizationId_fkey |
| Membership | userId | User | Membership_userId_fkey |
| Notification | organizationId | Organization | Notification_organizationId_fkey |
| Notification | outboxEventId | OutboxEvent | Notification_outboxEventId_fkey |
| Notification | recipientUserId | User | Notification_recipientUserId_fkey |
| OutboxEvent | organizationId | Organization | OutboxEvent_organizationId_fkey |
| Product | categoryId | Category | Product_categoryId_fkey |
| Product | organizationId | Organization | Product_organizationId_fkey |
| ProductBarcode | organizationId, productId | Product | ProductBarcode_organizationId_productId_fkey |
| ProductLot | organizationId, productId | Product | ProductLot_organizationId_productId_fkey |
| ProductPackaging | organizationId, productId, baseCode | ProductUnitProfile | Packaging_profile_fk |
| ProductSerial | salesOrderItemId, warehouseId, locationId, productId | SalesLocationAllocation | ProductSerial_allocation_fkey |
| ProductSerial | warehouseId, locationId, productId | LocationInventory | ProductSerial_location_stock_fkey |
| ProductSerial | salesOrderItemId, locationId, lotId | SalesLotAllocation | ProductSerial_lot_allocation_fkey |
| ProductSerial | productId, lotId | ProductLot | ProductSerial_lot_fkey |
| ProductSerial | warehouseId, locationId, productId, lotId | LotInventory | ProductSerial_lot_stock_fkey |
| ProductSerial | organizationId, productId | Product | ProductSerial_product_fkey |
| ProductSerial | organizationId, warehouseId | Warehouse | ProductSerial_warehouse_fkey |
| ProductUnitProfile | organizationId, productId | Product | UnitProfile_product_fk |
| PurchaseOrder | createdById | User | PurchaseOrder_createdById_fkey |
| PurchaseOrder | organizationId | Organization | PurchaseOrder_organizationId_fkey |
| PurchaseOrder | supplierId | Supplier | PurchaseOrder_supplierId_fkey |
| PurchaseOrder | warehouseId | Warehouse | PurchaseOrder_warehouseId_fkey |
| PurchaseOrderItem | productId | Product | PurchaseOrderItem_productId_fkey |
| PurchaseOrderItem | purchaseOrderId | PurchaseOrder | PurchaseOrderItem_purchaseOrderId_fkey |
| PurchaseReceipt | purchaseOrderId | PurchaseOrder | PurchaseReceipt_purchaseOrderId_fkey |
| PurchaseReceipt | receivedById | User | PurchaseReceipt_receivedById_fkey |
| PurchaseReceipt | warehouseId | Warehouse | PurchaseReceipt_warehouseId_fkey |
| PurchaseReceiptItem | purchaseOrderItemId | PurchaseOrderItem | PurchaseReceiptItem_purchaseOrderItemId_fkey |
| PurchaseReceiptItem | receiptId | PurchaseReceipt | PurchaseReceiptItem_receiptId_fkey |
| RefreshSession | userId | User | RefreshSession_userId_fkey |
| ReplenishmentPolicy | warehouseId, productId | Inventory | Replenishment_inventory_fk |
| ReplenishmentPolicy | organizationId, productId, packageCode | ProductPackaging | Replenishment_package_fk |
| ReplenishmentPolicy | organizationId, productId | Product | Replenishment_product_fk |
| ReplenishmentPolicy | organizationId, warehouseId | Warehouse | Replenishment_warehouse_fk |
| SalesFulfillment | fulfilledById | User | SalesFulfillment_fulfilledById_fkey |
| SalesFulfillment | salesOrderId | SalesOrder | SalesFulfillment_salesOrderId_fkey |
| SalesFulfillment | warehouseId | Warehouse | SalesFulfillment_warehouseId_fkey |
| SalesFulfillmentItem | fulfillmentId | SalesFulfillment | SalesFulfillmentItem_fulfillmentId_fkey |
| SalesFulfillmentItem | salesOrderItemId | SalesOrderItem | SalesFulfillmentItem_salesOrderItemId_fkey |
| SalesLocationAllocation | salesOrderItemId | SalesOrderItem | SalesLocationAllocation_salesOrderItemId_fkey |
| SalesLocationAllocation | warehouseId, locationId, productId | LocationInventory | SalesLocationAllocation_warehouseId_locationId_productId_fkey |
| SalesLotAllocation | salesOrderItemId, warehouseId, locationId, productId | SalesLocationAllocation | SalesLotAllocation_parent_fkey |
| SalesLotAllocation | warehouseId, locationId, productId, lotId | LotInventory | SalesLotAllocation_stock_fkey |
| SalesOrder | createdById | User | SalesOrder_createdById_fkey |
| SalesOrder | customerId | Customer | SalesOrder_customerId_fkey |
| SalesOrder | organizationId | Organization | SalesOrder_organizationId_fkey |
| SalesOrder | warehouseId | Warehouse | SalesOrder_warehouseId_fkey |
| SalesOrderItem | productId | Product | SalesOrderItem_productId_fkey |
| SalesOrderItem | salesOrderId | SalesOrder | SalesOrderItem_salesOrderId_fkey |
| SerialReturn | warehouseId, restockLocationId | WarehouseLocation | SerialReturn_location_fkey |
| SerialReturn | organizationId, productId, serialId | ProductSerial | SerialReturn_serial_fkey |
| SerialReturn | shipmentEventId | AuditLog | SerialReturn_shipment_fkey |
| SerialReturn | organizationId, warehouseId | Warehouse | SerialReturn_warehouse_fkey |
| StockMovement | createdById | User | StockMovement_createdById_fkey |
| StockMovement | productId | Product | StockMovement_productId_fkey |
| StockMovement | purchaseReceiptId | PurchaseReceipt | StockMovement_purchaseReceiptId_fkey |
| StockMovement | salesFulfillmentId | SalesFulfillment | StockMovement_salesFulfillmentId_fkey |
| StockMovement | warehouseId | Warehouse | StockMovement_warehouseId_fkey |
| Stocktake | createdById | User | Stocktake_createdById_fkey |
| Stocktake | organizationId, warehouseId | Warehouse | Stocktake_warehouse_fk |
| StocktakeLine | countedById | User | StocktakeLine_countedById_fkey |
| StocktakeLine | warehouseId, locationId | WarehouseLocation | StocktakeLine_location_fk |
| StocktakeLine | productId, lotId | ProductLot | StocktakeLine_lot_fk |
| StocktakeLine | organizationId, productId | Product | StocktakeLine_product_fk |
| StocktakeLine | organizationId, productId, serialId | ProductSerial | StocktakeLine_serial_fk |
| StocktakeLine | organizationId, warehouseId, stocktakeId | Stocktake | StocktakeLine_session_fk |
| Supplier | organizationId | Organization | Supplier_organizationId_fkey |
| Warehouse | organizationId | Organization | Warehouse_organizationId_fkey |
| WarehouseLocation | warehouseId | Warehouse | WarehouseLocation_warehouseId_fkey |
| WebhookAttempt | organizationId, deliveryId | WebhookDelivery | WebhookAttempt_organizationId_deliveryId_fkey |
| WebhookDelivery | organizationId, subscriptionId | WebhookSubscription | WebhookDelivery_organizationId_subscriptionId_fkey |
| WebhookSubscription | organizationId | Organization | WebhookSubscription_organizationId_fkey |
