"use server";

import { revalidatePath } from "next/cache";
import { ApiError, authenticatedApiFetch } from "@/lib/api/server-api";
import type { components } from "@/generated/openapi";
import type { ActionState } from "@/features/location-workflow/types";

type Schemas = components["schemas"];
type Operation = "authorize" | "receive" | "restock" | "dispose";

function requireId(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Invalid identifier");
  }
  return value;
}

export async function returnOperation(
  org: string, product: string, serial: string, returnId: string | null,
  operation: Operation, previous: ActionState, form: FormData,
): Promise<ActionState> {
  void previous;
  try {
    const base = `/organizations/${requireId(org)}/products/${requireId(product)}/serials/${requireId(serial)}/returns`;
    let endpoint = base;
    let body: object = {};
    if (operation === "authorize") {
      const reason = String(form.get("reason") ?? "").trim();
      if (!reason || reason.length > 500) return { error: "Enter a reason of 1–500 characters", success: null };
      body = {
        shipmentEventId: requireId(String(form.get("shipmentEventId") ?? "")), reason,
      } satisfies Schemas["AuthorizeSerialReturnDto"];
    } else {
      endpoint += `/${requireId(returnId ?? "")}/${operation}`;
      if (operation === "restock") {
        body = { locationId: requireId(String(form.get("locationId") ?? "")) } satisfies Schemas["RestockSerialReturnDto"];
      }
    }
    await authenticatedApiFetch(endpoint, { method: "POST", body: JSON.stringify(body) });
    revalidatePath(`/organizations/${org}`, "layout");
    return { error: null, success: "Return operation completed" };
  } catch (error) {
    return { error: error instanceof ApiError ? error.message : "Return operation failed. Refresh and try again.", success: null };
  }
}
