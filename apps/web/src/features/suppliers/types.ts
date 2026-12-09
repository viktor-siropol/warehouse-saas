import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type Supplier = BusinessSchemas["SupplierListResponseDto"];

export type SupplierActionState = {
  error: string | null;
  success: string | null;
};
