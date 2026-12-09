import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type InventoryProduct = BusinessSchemas["LowStockProductResponseDto"];

export type InventoryItem = BusinessSchemas["WarehouseInventoryItemResponseDto"];

export type WarehouseInventory = BusinessSchemas["WarehouseInventoryResponseDto"];

export type LowStockItem = BusinessSchemas["LowStockItemResponseDto"];

export type StockMovement = BusinessSchemas["StockMovementResponseDto"];

export type InventoryActionState = {
  error: string | null;
  success: string | null;
};
