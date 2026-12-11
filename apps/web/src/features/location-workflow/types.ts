import type { components } from "@/generated/openapi";

export type Schemas = components["schemas"];
export type Location = Schemas["WarehouseLocationResponseDto"];
export type LocationStock = Schemas["LocationStockItemDto"];
export type Barcode = Schemas["ProductBarcodeResponseDto"];
export type BarcodeLookup = Schemas["BarcodeLookupResponseDto"];
export type Allocation = Schemas["SalesAllocationDto"];
export type ActionState = { error: string | null; success: string | null };
export type WarehouseOperation = "create" | "rename" | "activate" | "deactivate" | "receive" | "transfer";
export type SalesOperation = "reserve" | "pick" | "pack" | "stage" | "ship";
