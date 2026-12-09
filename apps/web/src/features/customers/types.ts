import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type Customer = BusinessSchemas["CustomerListResponseDto"];

export type CustomerActionState = {
  error: string | null;
  success: string | null;
};
