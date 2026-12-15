import type { components } from "@/generated/openapi";
export type Schemas = components["schemas"];
export type Lot = Schemas["ProductLotResponseDto"];
export type LotStock = Schemas["LotInventoryResponseDto"];
export type LotTrace = Schemas["LotTraceResponseDto"];
export type LotsByProduct = Record<string, Lot[]>;
export function isUsable(lot: Lot) {
  return !lot.recalledAt && (!lot.expiryDate || lot.expiryDate >= new Date().toISOString().slice(0, 10));
}
