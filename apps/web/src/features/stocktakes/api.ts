import "server-only";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/features/auth/get-current-user";
import type { components } from "@/generated/openapi";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";

type Schema = components["schemas"];
export type Session = Schema["StocktakeResponseDto"];
export type Line = Schema["CountingLineDto"];
type Page = Schema["CountingPageDto"];
type Event = Schema["StocktakeEventDto"];
export const states = ["DRAFT", "IN_PROGRESS", "SUBMITTED", "APPROVED", "RECONCILED", "CANCELLED"];

export function uuid(value: string) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) throw new Error("Invalid identifier");
  return value;
}
export function offset(value?: string) {
  return typeof value === "string" && /^\d{1,7}$/.test(value) ? Math.min(Number(value), 1000000) : 0;
}
export async function membership(org: string) {
  const user = await getCurrentUser();
  const role = user.memberships.find(m => m.organization.id === org)?.role;
  if (!role) notFound();
  return { manager: ["OWNER", "ADMIN", "MANAGER"].includes(role), base: `/organizations/${uuid(org)}/stocktakes` };
}
export function list(base: string, query: URLSearchParams) {
  return authenticatedApiFetch<Session[]>(base + "?" + query);
}
export async function detail(path: string) {
  try {
    return await authenticatedApiFetch<Session>(path);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
}
export function history(path: string, skip: number) {
  return authenticatedApiFetch<Event[]>(`${path}/history?limit=11&offset=${skip}`);
}
export function lines(path: string, skip: number) {
  return authenticatedApiFetch<Page>(`${path}/lines?limit=100&offset=${skip}`);
}

// Review every page of the same version. Never reconcile a partial serial checklist.
export async function review(path: string, first: Page, version: number) {
  const losses: Line[] = [];
  let short = 0, surplus = 0, seen = 0;
  let page = first;
  for (;;) {
    if (page.version !== version || page.total !== first.total || page.remaining !== 0 ||
        (!page.items.length && seen < page.total)) return null;
    for (const line of page.items) {
      if (line.difference === null) return null;
      if (line.difference.startsWith("-")) {
        short++;
        if (line.serialId) losses.push(line);
      } else if (line.difference !== "0") surplus++;
    }
    seen += page.items.length;
    if (seen >= first.total) break;
    page = await lines(path, seen);
  }
  return seen === first.total ? { short, surplus, losses } : null;
}
