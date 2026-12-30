import "server-only";

import { getCurrentUser } from "@/features/auth/get-current-user";

export function hasManagementRole(role: string | undefined) {
  return role === "OWNER" || role === "ADMIN" || role === "MANAGER";
}

export async function canViewJobs(organizationId: string) {
  const user = await getCurrentUser();
  const membership = user.memberships.find((item) => item.organization.id === organizationId);
  return hasManagementRole(membership?.role);
}

export function contactLabel(value: string | null | undefined, permitted: boolean) {
  if (!permitted || value === "***") return "Restricted";
  return value ?? "—";
}
