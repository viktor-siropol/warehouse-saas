import "server-only";
import { authenticatedApiFetch } from "@/lib/api/server-api";
import type { Allocation, Barcode, BarcodeLookup, Location, LocationStock } from "./types";

export function getLocations(org: string, warehouse: string) {
  return authenticatedApiFetch<Location[]>(`/organizations/${org}/warehouses/${warehouse}/locations`);
}
export function getLocationStock(org: string, warehouse: string, location: string) {
  return authenticatedApiFetch<LocationStock[]>(`/organizations/${org}/warehouses/${warehouse}/locations/${location}/inventory`);
}
export function getBarcodes(org: string, product: string) {
  return authenticatedApiFetch<Barcode[]>(`/organizations/${org}/products/${product}/barcodes`);
}
export function lookupBarcode(org: string, value: string) {
  return authenticatedApiFetch<BarcodeLookup>(`/organizations/${org}/product-barcodes/lookup?${new URLSearchParams({ value })}`);
}
export function getAllocations(org: string, order: string) {
  return authenticatedApiFetch<Allocation[]>(`/organizations/${org}/sales-orders/${order}/allocations`);
}
