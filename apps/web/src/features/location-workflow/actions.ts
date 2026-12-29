"use server";

import { revalidatePath } from "next/cache";
import { ApiError, authenticatedApiFetch } from "@/lib/api/server-api";
import type { ActionState, SalesOperation, WarehouseOperation, Schemas } from "./types";

function field(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}

function id(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Invalid identifier");
  }
  return value;
}

function quantity(form: FormData) {
  const value = field(form, "quantity");
  if (!/^\d{1,15}(?:\.\d{1,3})?$/.test(value) || !/[1-9]/.test(value)) {
    throw new Error("Enter a positive quantity with at most three decimal places");
  }
  return value;
}

function fail(error: unknown): ActionState {
  return {
    error: error instanceof ApiError ? error.message :
      error instanceof Error && (error.message.startsWith("Enter a positive") || error.message === "Invalid identifier") ? error.message :
        "Operation failed. Please try again.",
    success: null,
  };
}

function refreshStock(org: string, warehouse: string) {
  revalidatePath(`/organizations/${org}/warehouses/${warehouse}/locations`);
  revalidatePath(`/organizations/${org}/warehouses/${warehouse}/inventory`);
  revalidatePath(`/organizations/${org}/inventory/low-stock`);
  revalidatePath(`/organizations/${org}/stock-movements`);
}

export async function warehouseOperation(
  org: string, warehouse: string, operation: WarehouseOperation, location: string | null,
  previous: ActionState, form: FormData,
): Promise<ActionState> {
  void previous;
  try {
    const base = `/organizations/${id(org)}/warehouses/${id(warehouse)}/locations`;
    let endpoint = base;
    let method = "POST";
    let body: object;
    switch (operation) {
      case "create": {
        const input = {
          code: field(form, "code"), name: field(form, "name"),
          kind: field(form, "kind") as Schemas["WarehouseLocationResponseDto"]["kind"],
        } satisfies Schemas["CreateWarehouseLocationDto"];
        body = input;
        break;
      }
      case "rename":
        endpoint += `/${id(location ?? "")}`;
        method = "PATCH";
        body = { name: field(form, "name") } satisfies Schemas["RenameWarehouseLocationDto"];
        break;
      case "activate":
      case "deactivate":
        endpoint += `/${id(location ?? "")}/status`;
        method = "PATCH";
        body = { isActive: operation === "activate" } satisfies Schemas["SetWarehouseLocationStatusDto"];
        break;
      case "receive":
        endpoint += `/${id(location ?? "")}/receipts`;
        body = { productId: id(field(form, "productId")), quantity: quantity(form),
          note: field(form, "note") || undefined };
        break;
      case "transfer":
        endpoint += "/transfers";
        body = { fromLocationId: id(location ?? ""), toLocationId: id(field(form, "toLocationId")),
          productId: id(field(form, "productId")), quantity: quantity(form) } satisfies Schemas["TransferLocationStockDto"];
        break;
      default: throw new Error("Unknown operation");
    }
    await authenticatedApiFetch(endpoint, { method, body: JSON.stringify(body) });
    refreshStock(org, warehouse);
    return { error: null, success: "Location operation completed" };
  } catch (error) {
    return fail(error);
  }
}

export async function barcodeOperation(
  org: string, product: string, operation: "add" | "remove", barcode: string | null,
  previous: ActionState, form: FormData,
): Promise<ActionState> {
  void previous;
  try {
    const base = `/organizations/${id(org)}/products/${id(product)}/barcodes`;
    if (operation === "add") {
      const body = { value: field(form, "value") } satisfies Schemas["BarcodeValueDto"];
      await authenticatedApiFetch(base, { method: "POST", body: JSON.stringify(body) });
    } else if (operation === "remove") {
      await authenticatedApiFetch(`${base}/${id(barcode ?? "")}`, { method: "DELETE" });
    } else {
      throw new Error("Unknown operation");
    }
    revalidatePath(`/organizations/${org}/products/barcodes`);
    return { error: null, success: operation === "add" ? "Barcode added" : "Barcode removed" };
  } catch (error) {
    return fail(error);
  }
}

export async function salesOperation(
  org: string, order: string, warehouse: string, operation: SalesOperation,
  item: string, location: string | null, previous: ActionState, form: FormData,
): Promise<ActionState> {
  void previous;
  try {
    const base = `/organizations/${id(org)}/sales-orders/${id(order)}`;
    const salesOrderItemId = id(item);
    const amount = quantity(form);
    const lotId = field(form, "lotId") ? id(field(form, "lotId")) : undefined;
    let endpoint: string;
    let body: object;
    switch (operation) {
      case "reserve":
        endpoint = "reservations";
        {
          const fefo = field(form, "fefo") === "true";
          const rawLocation = field(form, "locationId");
          if (fefo && lotId) return { error: "Select either FEFO or a specific lot", success: null };
          if (!rawLocation && !fefo && !lotId) return { error: "Select a storage location", success: null };
          body = { items: [{ salesOrderItemId, quantity: amount, packageCode: field(form, "packageCode") || undefined, locationId: rawLocation ? id(rawLocation) : undefined, lotId, fefo: fefo || undefined }] } satisfies Schemas["ReserveSalesOrderDto"];
        }
        break;
      case "ship":
        endpoint = "shipments";
        body = { items: [{ salesOrderItemId, quantity: amount, packageCode: field(form, "packageCode") || undefined, lotId }],
          note: field(form, "note") || undefined };
        break;
      case "pick":
      case "pack":
      case "stage":
        endpoint = operation === "pick" ? "picks" : operation === "pack" ? "packs" : "shipping-staging";
        body = { salesOrderItemId, fromLocationId: id(location ?? ""),
          toLocationId: id(field(form, "toLocationId")), quantity: amount, packageCode: field(form, "packageCode") || undefined, lotId } satisfies Schemas["MoveSalesAllocationDto"];
        break;
      default: throw new Error("Unknown operation");
    }
    id(warehouse);
    await authenticatedApiFetch(`${base}/${endpoint}`, { method: "POST", body: JSON.stringify(body) });
    revalidatePath(`/organizations/${org}/sales-orders`);
    revalidatePath(`/organizations/${org}/sales-orders/${order}`);
    revalidatePath(`/organizations/${org}/sales-orders/${order}/locations`);
    refreshStock(org, warehouse);
    return { error: null, success: "Sales location operation completed" };
  } catch (error) {
    return fail(error);
  }
}
