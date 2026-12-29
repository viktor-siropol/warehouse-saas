"use server";

import { revalidatePath } from "next/cache";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";
import { getCurrentUser } from "@/features/auth/get-current-user";
import type { components } from "@/generated/openapi";

type Result = { error?: string; saved?: boolean; draft?: components["schemas"]["SuggestedDraftViewDto"] };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function saveProcurement(org: string, warehouseId: string, form: FormData): Promise<Result> {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const amount = (name: string) => field(name).replace(",", ".");
  if (!uuid.test(org) || !uuid.test(warehouseId)) return { error: "Select a warehouse." };
  const user = await getCurrentUser();
  const role = user.memberships.find(m => m.organization.id === org)?.role;
  if (!role || !["OWNER", "ADMIN", "MANAGER"].includes(role)) return { error: "Supervisor access required." };
  const root = "/organizations/" + org;
  const path = root + "/procurement-suggestions";
  try {
    if (field("operation") === "policy") {
      const product = field("product");
      if (!uuid.test(product) || !/^\d+$/.test(field("version")) || !/^\d+$/.test(field("leadTimeDays"))) {
        return { error: "Check the product, version and lead time." };
      }
      const body = {
        version: Number(field("version")), leadTimeDays: Number(field("leadTimeDays")),
        reorderPoint: amount("reorderPoint"), safetyStock: amount("safetyStock"),
        dailyDemand: amount("dailyDemand"), targetStock: amount("targetStock"),
        packageCode: field("packageCode") || null,
      };
      await authenticatedApiFetch(root + "/warehouses/" + warehouseId + "/inventory/" + product + "/replenishment-policy",
        { method: "PUT", body: JSON.stringify(body) });
      revalidatePath(root + "/warehouses/" + warehouseId + "/inventory");
      revalidatePath(path);
      return { saved: true };
    }
    const ids = form.getAll("selected").map(String);
    if (field("operation") !== "draft" || !uuid.test(field("supplierId")) || !ids.length || ids.length > 25 ||
        new Set(ids).size !== ids.length || ids.some(id => !uuid.test(id) || !/^\d+$/.test(field("version-" + id)))) {
      return { error: "Choose a supplier and 1–25 distinct products." };
    }
    const items = ids.map(productId => ({
      productId, version: Number(field("version-" + productId)), suggestedQuantity: field("qty-" + productId),
      packageCode: field("pack-" + productId) || null, basePerUnit: field("size-" + productId) || null,
      unitCost: amount("cost-" + productId),
    }));
    const draft = await authenticatedApiFetch<components["schemas"]["SuggestedDraftViewDto"]>(path + "/purchase-orders", {
      method: "POST", body: JSON.stringify({ warehouseId, supplierId: field("supplierId"), currency: field("currency").toUpperCase(), items }),
    });
    revalidatePath(root + "/purchase-orders");
    return { draft };
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) return { error: "Conflict. Refresh and check current stock, packaging, policy version and existing drafts." };
    if (e instanceof ApiError && e.status < 500) return { error: "Request rejected (" + e.status + "). Check quantities, target, currency and access." };
    return { error: "Could not confirm the result. Check saved policies and purchase orders before retrying." };
  }
}
