import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type PurchaseOrderStatus = BusinessSchemas["PurchaseOrderListResponseDto"]["status"];

export type PurchaseOrderListItem = BusinessSchemas["PurchaseOrderListResponseDto"];

export type PurchaseOrderDetail = BusinessSchemas["PurchaseOrderDetailResponseDto"];

export type ProcurementActionState = {
  error: string | null;
  success: string | null;
};
