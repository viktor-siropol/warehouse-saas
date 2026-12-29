"use server";

import { revalidatePath } from "next/cache";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";
import { getCurrentUser } from "@/features/auth/get-current-user";
import type { components } from "@/generated/openapi";

type Schema = components["schemas"];
export type Profile = Schema["UnitProfileViewDto"];
export type Result = { error?: string; message?: string };

function path(org: string, product: string) {
  for (const id of [org, product]) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw new Error("Invalid ID");
  }
  return "/organizations/" + org + "/products/" + product + "/units";
}

export async function getUnitProfile(org: string, product: string): Promise<Profile | null> {
  try {
    return await authenticatedApiFetch<Profile>(path(org, product));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export async function submitUnit(org: string, product: string, previous: Result, form: FormData): Promise<Result> {
  void previous;
  const root = path(org, product);
  function field(key: string) { return String(form.get(key) ?? "").trim(); }
  const op = field("operation");
  try {
    if (op === "preview") {
      const body = { code: field("code"), quantity: field("quantity").replace(",", "."), serialized: form.has("serialized") };
      const result = await authenticatedApiFetch<Schema["UnitPreviewViewDto"]>(root + "/preview", {
        method: "POST", body: JSON.stringify(body),
      });
      return { message: body.quantity + " " + body.code + " = " + result.baseQuantity + " " + result.baseCode };
    }
    const user = await getCurrentUser();
    const role = user.memberships.find(m => m.organization.id === org)?.role;
    if (!role || !["OWNER", "ADMIN", "MANAGER"].includes(role)) return { error: "Supervisor access required." };
    if (op === "create") {
      await authenticatedApiFetch(root, { method: "POST", body: JSON.stringify({ baseCode: field("baseCode").toUpperCase() }) });
    } else {
      if (!/^(0|[1-9]\d*)$/.test(field("version"))) return { error: "Reload the product." };
      const data = { version: Number(field("version")), basePerUnit: field("basePerUnit").replace(",", "."), wholeOnly: form.has("wholeOnly") };
      if (op === "add") {
        await authenticatedApiFetch(root + "/packages", { method: "POST", body: JSON.stringify({ ...data, code: field("code").toUpperCase() }) });
      } else if (op === "edit" && /^[\da-f-]{36}$/i.test(field("id"))) {
        await authenticatedApiFetch(root + "/packages/" + field("id"), {
          method: "PATCH", body: JSON.stringify({ ...data, isActive: form.has("isActive") }),
        });
      } else return { error: "Invalid operation." };
    }
    revalidatePath("/organizations/" + org + "/products/units");
    return { message: "Saved" };
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) return { error: e.status === 409
      ? "Duplicate code or concurrent update. Refresh before retrying." : e.message };
    return { error: "Could not confirm the result. Refresh before retrying." };
  }
}
