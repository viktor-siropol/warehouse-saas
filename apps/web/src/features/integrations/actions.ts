"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function changeIntegration(org: string, form: FormData): Promise<{ error?: string; secret?: string }> {
  const invalid = { error: "Check the name, selection and other fields." };
  if (typeof org !== "string" || !uuid.test(org)) return invalid;
  const user = await getCurrentUser();
  if (!user.memberships.some(m => m.organization.id === org && m.role === "OWNER")) {
    return { error: "Owner access required." };
  }
  const field = (k: string) => String(form.get(k) ?? "").trim();
  const values = (k: string) => form.getAll(k).map(String);
  const op = field("op");
  const id = field("id");
  const name = field("name");
  const expectedPrefix = field("prefix");
  const root = "/organizations/" + org;
  const keys = root + "/api-keys";
  const hooks = root + "/webhooks";
  if (op !== "create" && op !== "subscribe" && !uuid.test(id)) return invalid;
  let url: string;
  let body: object | undefined;
  let method: "POST" | "PATCH" = "POST";
  switch (op) {
    case "create":
      url = keys;
      body = { name, scopes: values("scopes"), expiresInDays: Number(field("days")) };
      break;
    case "rotate":
      url = keys + "/" + id + "/rotate";
      body = { expectedPrefix };
      break;
    case "revoke":
      url = keys + "/" + id + "/revoke";
      break;
    case "scopes":
      url = keys + "/" + id + "/scopes";
      method = "PATCH";
      body = { expectedPrefix, expectedScopes: values("previous"), scopes: values("scopes") };
      break;
    case "subscribe":
      url = hooks;
      body = { name, endpoint: field("endpoint"), eventTypes: values("events") };
      break;
    case "events":
      url = hooks + "/" + id + "/events";
      method = "PATCH";
      body = { eventTypes: values("events") };
      break;
    case "resume":
    case "pause":
      url = hooks + "/" + id + "/state";
      method = "PATCH";
      body = { isActive: op === "resume" };
      break;
    default: return invalid;
  }
  try {
    const result = await authenticatedApiFetch<{ secret?: string; signingSecret?: string }>(
      url, { method, ...(body ? { body: JSON.stringify(body) } : {}) },
    );
    revalidatePath(root + "/integrations");
    return { secret: result.secret ?? result.signingSecret };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 503) return { error: "Webhook configuration unavailable. Contact the administrator." };
      if (e.status === 409) return { error: "Conflict. Refresh before making another change." };
      if (e.status === 400) return { error: "Check the selected options and any HTTPS host restrictions." };
    }
    return { error: "Could not confirm the change. Refresh and verify before retrying." };
  }
}
