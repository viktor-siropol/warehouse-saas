import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { getSalesOrder } from "@/features/sales-orders/api/get-sales-order";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { SalesLocationPanel } from "@/features/location-workflow/sales-panel";

export default async function SalesOrderLocationsPage({ params }: {
  params: Promise<{ organizationId: string; salesOrderId: string }>;
}) {
  const { organizationId: org, salesOrderId } = await params;
  const [order, user] = await Promise.all([getSalesOrder(org, salesOrderId), getCurrentUser()]);
  const canWrite = Boolean(user.memberships.find(row => row.organization.id === org) && order.warehouse.isActive);
  const canReserve = canWrite && ["CONFIRMED", "PARTIALLY_RESERVED", "RESERVED", "PARTIALLY_FULFILLED"].includes(order.status);
  const canFulfill = canWrite && ["PARTIALLY_RESERVED", "RESERVED", "PARTIALLY_FULFILLED"].includes(order.status);
  return <>
    <PageHeader title="Physical location workflow" description={`${order.number} · ${order.warehouse.code} · ${order.status}`}
      actions={<Button asChild variant="outline"><Link href={`/organizations/${org}/sales-orders/${salesOrderId}`}>Back to sales order</Link></Button>} />
    <SalesLocationPanel org={org} order={order} canReserve={canReserve} canFulfill={canFulfill} />
  </>;
}
