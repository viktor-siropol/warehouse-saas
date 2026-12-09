import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type Warehouse = BusinessSchemas["WarehouseResponseDto"];

export type WarehouseActionState = {
  error: string | null;
  success: string | null;
};
