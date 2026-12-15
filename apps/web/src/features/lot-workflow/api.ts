import "server-only";
import { authenticatedApiFetch } from "@/lib/api/server-api";
import type { Lot, LotStock, LotTrace, LotsByProduct } from "./types";
export function getLots(org: string, product: string) {
  return authenticatedApiFetch<Lot[]>(`/organizations/${org}/products/${product}/lots`);
}
export function getLotStock(org: string, product: string, lot: string) {
  return authenticatedApiFetch<LotStock[]>(`/organizations/${org}/products/${product}/lots/${lot}/inventory`);
}
export function getLotTrace(org: string, product: string, lot: string) {
  return authenticatedApiFetch<LotTrace>(`/organizations/${org}/products/${product}/lots/${lot}/trace`);
}
// Limit concurrent requests and request only distinct products on the order.
export async function getOrderLots(org: string, ids: string[]): Promise<LotsByProduct> {
  const unique = [...new Set(ids)];
  const result: LotsByProduct = {};
  for (let i = 0; i < unique.length; i += 8) {
    await Promise.all(unique.slice(i, i + 8).map(async product => {
      result[product] = await getLots(org, product);
    }));
  }
  return result;
}
