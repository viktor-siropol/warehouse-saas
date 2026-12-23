import "server-only";
import { authenticatedApiFetch } from "@/lib/api/server-api";
import type { components } from "@/generated/openapi";

type Schemas = components["schemas"];
export type Serial = Schemas["ProductSerialResponseDto"];
export type SerialReturn = Schemas["SerialReturnResponseDto"];
export type HistoryEvent = Schemas["SerialHistoryEventDto"];

function base(org: string, product: string) {
  return `/organizations/${org}/products/${product}/serials`;
}

export function getSerials(org: string, product: string, number: string, offset = 0) {
  const query = new URLSearchParams({ limit: "100", offset: String(offset) });
  if (number) query.set("serialNumber", number);
  return authenticatedApiFetch<Serial[]>(`${base(org, product)}?${query}`);
}

export function getSerial(org: string, product: string, serial: string) {
  return authenticatedApiFetch<Serial>(`${base(org, product)}/${serial}`);
}

export function getSerialHistory(org: string, product: string, serial: string, offset = 0) {
  return authenticatedApiFetch<HistoryEvent[]>(
    `${base(org, product)}/${serial}/traceability?limit=100&offset=${offset}`,
  );
}

export function getSerialReturns(org: string, product: string, serial: string, offset = 0) {
  return authenticatedApiFetch<SerialReturn[]>(
    `${base(org, product)}/${serial}/returns?limit=100&offset=${offset}`,
  );
}
