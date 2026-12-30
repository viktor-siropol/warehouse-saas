import { notFound } from "next/navigation";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { authenticatedApiFetch } from "@/lib/api/server-api";
import { PageHeader } from "@/components/layout/page-header";
import { IntegrationPanel } from "@/features/integrations/panel";
import type { components } from "@/generated/openapi";

type Props = {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
export default async function IntegrationsPage({ params, searchParams }: Props) {
  const { organizationId: org } = await params;
  const user = await getCurrentUser();
  if (!user.memberships.some(m => m.organization.id === org && m.role === "OWNER")) notFound();
  const q = await searchParams;
  const tab = q.tab === "hooks" ? "hooks" : "keys";
  const offset = typeof q.offset === "string" && /^\d{1,7}$/.test(q.offset) && Number(q.offset) <= 1000000 ? Number(q.offset) : 0;
  const root = "/organizations/" + org;
  const query = "?limit=10&offset=" + offset;
  const [keys, hooks, events] = await Promise.all([
    tab === "keys" ? authenticatedApiFetch<components["schemas"]["IntegrationKeyPageDto"]>(root + "/api-keys" + query) : null,
    tab === "hooks" ? authenticatedApiFetch<components["schemas"]["WebhookPageDto"]>(root + "/webhooks" + query) : null,
    tab === "hooks" ? authenticatedApiFetch<string[]>(root + "/webhooks/event-types") : [],
  ]);
  return <>
    <PageHeader title="Integrations" description="Manage read access and outgoing event subscriptions." />
    <IntegrationPanel key={org + tab + offset} org={org} keys={keys} hooks={hooks} events={events} offset={offset} />
  </>;
}
