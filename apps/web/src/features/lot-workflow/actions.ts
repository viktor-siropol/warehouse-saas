"use server";
import { revalidatePath } from "next/cache";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";
import type { ActionState } from "@/features/location-workflow/types";
import type { Schemas } from "./types";

type Operation = "create" | "recall" | "receive" | "putaway" | "issue" | "adjust" | "transfer";
function field(form: FormData, name: string) { return String(form.get(name) ?? "").trim(); }
function id(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error("Invalid identifier");
  return value;
}
function optionalId(value: string) { return value ? id(value) : undefined; }
export async function lotOperation(org: string, product: string, lot: string | null, warehouse: string | null,
  location: string | null, operation: Operation, previous: ActionState, form: FormData): Promise<ActionState> {
  void previous;
  try {
    const root = `/organizations/${id(org)}`;
    const base = `${root}/products/${id(product)}/lots`;
    let endpoint: string;
    let body: object;
    if (operation === "create") {
      endpoint = base;
      body = { code: field(form, "code"), expiryDate: field(form, "expiryDate") || undefined } satisfies Schemas["CreateProductLotDto"];
    } else if (operation === "recall") {
      if (field(form, "confirmRecall") !== "yes") return { error: "Confirm the permanent recall", success: null };
      endpoint = `${base}/${id(lot ?? "")}/recall`;
      body = { reason: field(form, "reason") } satisfies Schemas["RecallProductLotDto"];
    } else {
      const lotId = id(lot ?? "");
      const warehouseId = id(warehouse ?? "");
      const locationId = optionalId(location ?? "");
      const quantity = field(form, "quantity");
      const note = field(form, "note") || undefined;
      const inventory = `${root}/warehouses/${warehouseId}/inventory`;
      switch (operation) {
        case "receive":
          endpoint = locationId ? `${root}/warehouses/${warehouseId}/locations/${locationId}/receipts` : `${inventory}/receipts`;
          body = { productId: product, lotId, quantity, note } satisfies Schemas["ReceiptStockDto"];
          break;
        case "putaway":
          endpoint = `${root}/warehouses/${warehouseId}/locations/transfers`;
          body = { productId: product, lotId, quantity, fromLocationId: id(location ?? ""), toLocationId: id(field(form, "toLocationId")) } satisfies Schemas["TransferLocationStockDto"];
          break;
        case "issue":
          endpoint = `${inventory}/issues`;
          body = { productId: product, lotId, locationId, quantity, note } satisfies Schemas["IssueStockDto"];
          break;
        case "adjust":
          endpoint = `${inventory}/adjustments`;
          body = { productId: product, lotId, locationId, delta: field(form, "delta"), note: note ?? "" } satisfies Schemas["AdjustStockDto"];
          break;
        case "transfer":
          endpoint = `${root}/inventory/transfers`;
          body = { productId: product, lotId, quantity, fromWarehouseId: warehouseId,
            fromLocationId: locationId, toWarehouseId: id(field(form, "toWarehouseId")), note } satisfies Schemas["TransferStockDto"];
          break;
        default: throw new Error("Unknown operation");
      }
    }
    await authenticatedApiFetch(endpoint, { method: "POST", body: JSON.stringify(body) });
    // All related views read fresh server data after a successful operation.
    revalidatePath(`/organizations/${org}`, "layout");
    return { error: null, success: operation === "create" ? "Lot created" : operation === "recall" ? "Lot recalled" : "Lot stock operation completed" };
  } catch (error) {
    return { error: error instanceof ApiError ? error.message : "Lot operation failed. Please try again.", success: null };
  }
}
