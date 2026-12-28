"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { components } from "@/generated/openapi";
import { ApiError, authenticatedApiFetch } from "@/lib/api/server-api";
import { membership, uuid, type Session } from "./api";

type Schema = components["schemas"];
type Op = "create" | "start" | "cancel" | "count" | "recount" | "submit" | "approve" | "reconcile";
export type Intent = { org: string; op: Op; id?: string; version?: number; line?: string; lineVersion?: number };
export type Result = { error?: string; conflict?: boolean; saved?: boolean };

function version(n?: number) {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 2147483646) throw new Error("Invalid version");
  return n;
}

export async function mutate(intent: Intent, previous: Result, form: FormData): Promise<Result> {
  void previous;
  const { org, op } = intent;
  const { base, manager } = await membership(org);
  if (!manager && op !== "count" && op !== "submit") return { error: "Supervisor permission required." };
  let created: string | undefined;
  try {
    let path = base;
    let body: object;
    if (op === "create") {
      body = { warehouseId: uuid(String(form.get("warehouseId"))) } satisfies Schema["CreateStocktakeDto"];
    } else {
      path += "/" + uuid(intent.id ?? "");
      const v = version(intent.version);
      if (op === "count" || op === "recount") {
        path += `/lines/${uuid(intent.line ?? "")}/${op}`;
        const data = { version: v, lineVersion: version(intent.lineVersion) } satisfies Schema["CountingVersionDto"];
        if (op === "count") {
          const countedQuantity = String(form.get("countedQuantity") ?? "").trim().replace(",", ".");
          if (!/^(0|[1-9][0-9]{0,14})(\.[0-9]{1,3})?$/.test(countedQuantity))
            return { error: "Use a non-negative quantity with up to 3 decimal places." };
          body = { ...data, countedQuantity } satisfies Schema["PhysicalCountDto"];
        } else body = data;
      } else if (op === "reconcile") {
        const reason = String(form.get("reason") ?? "").trim();
        if (!reason || reason.length > 160 || form.get("confirmed") !== "yes")
          return { error: "Enter a reason and confirm the stock adjustments." };
        const disposeSerialIds = form.getAll("disposeSerialIds").map(value => uuid(String(value)));
        body = { version: v, reason, disposeSerialIds } satisfies Schema["ReconcileDto"];
        path += "/reconcile";
      } else if (op === "approve" || op === "submit" || op === "start" || op === "cancel") {
        path += "/" + op;
        body = { version: v } satisfies Schema["StocktakeVersionDto"];
      } else return { error: "Unknown operation." };
    }
    const result = await authenticatedApiFetch<Pick<Session, "id">>(path, { method: "POST", body: JSON.stringify(body) });
    if (op === "create") created = uuid(result.id);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      return { error: error.message, conflict: error.status === 409 };
    }
    return { error: "Could not confirm the result. Refresh the session before retrying.", conflict: true };
  }
  revalidatePath(base);
  if (intent.id) revalidatePath(base + "/" + uuid(intent.id));
  if (op === "reconcile") revalidatePath(`/organizations/${org}`, "layout");
  if (created) redirect(base + "/" + created);
  return { saved: true };
}
