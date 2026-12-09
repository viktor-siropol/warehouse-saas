import type { components } from "@/generated/openapi";

type BusinessSchemas = components["schemas"];

export type SalesOrderStatus = BusinessSchemas["SalesOrderListResponseDto"]["status"];

export type SalesOrderListItem = BusinessSchemas["SalesOrderListResponseDto"];

export type SalesOrderDetail = BusinessSchemas["SalesOrderDetailResponseDto"];

export type SalesOrderActionState = {
  error: string | null;
  success: string | null;
};
