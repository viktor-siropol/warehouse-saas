import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { membership, list, states, offset } from "@/features/stocktakes/api";
import { Operation, Refresh } from "@/features/stocktakes/controls";
import { field, date, Pager, Status, words } from "@/features/stocktakes/common";

export default async function StocktakesPage({ params, searchParams }: {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<{ warehouseId?: string; status?: string; offset?: string }>;
}) {
  const { organizationId: org } = await params;
  const { base, manager } = await membership(org);
  const filters = await searchParams;
  const warehouses = await getWarehouses(org);
  const active = warehouses.filter(w => w.isActive);
  const chosen = warehouses.find(w => w.id === filters.warehouseId);
  const status = states.find(s => s === filters.status);
  const skip = offset(filters.offset);
  const extra: Record<string, string> = {};
  if (chosen) extra.warehouseId = chosen.id;
  if (status) extra.status = status;
  const rows = await list(base, new URLSearchParams({ ...extra, limit: "21", offset: String(skip) }));
  return <>
    <PageHeader title="Stocktakes" description="Count physical stock, review variances and reconcile inventory." actions={<Refresh />} />
    {manager && <Card>
      <CardHeader><CardTitle>New stocktake</CardTitle></CardHeader>
      <CardContent>
        {active.length ? <Operation intent={{ org, op: "create" }} label="Create stocktake">
          <label className="grid gap-1 text-sm">Warehouse
            <select name="warehouseId" className={field} required defaultValue={chosen?.isActive ? chosen.id : ""}>
              <option value="" disabled>Select a warehouse</option>
              {active.map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </select>
          </label>
        </Operation> : <Link className="underline" href={`/organizations/${org}/warehouses`}>Add or activate a warehouse first</Link>}
      </CardContent>
    </Card>}
    <Card>
      <CardHeader><CardTitle>Counting sessions</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <form action={base} method="get" className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Filter by warehouse
            <select name="warehouseId" className={field} defaultValue={chosen?.id ?? ""}>
              <option value="">All warehouses</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Status
            <select name="status" className={field} defaultValue={status ?? ""}>
              <option value="">All statuses</option>
              {states.map(s => <option key={s} value={s}>{words(s)}</option>)}
            </select>
          </label>
          <Button type="submit" variant="outline">Apply filters</Button>
          <Button asChild variant="ghost"><Link href={base}>Reset</Link></Button>
        </form>
        {!rows.length ? <p className="py-6 text-muted-foreground">No stocktakes found. Try another filter or start a new session.</p> :
          <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm">
            <thead className="text-muted-foreground"><tr>{["Session", "Warehouse", "Status", "Lines", "Created", ""].map(h =>
              <th className="px-3 py-2" key={h}>{h}</th>)}</tr></thead>
            <tbody>{rows.slice(0,20).map(row => <tr key={row.id} className="border-t">
              <td className="p-3 font-mono">{row.id.slice(0,8)}</td>
              <td className="p-3 font-medium">{warehouses.find(w => w.id === row.warehouseId)?.name ?? row.warehouseId}</td>
              <td className="p-3"><Status value={row.status} /></td>
              <td className="p-3">{row.lineCount}</td><td className="p-3">{date(row.createdAt)}</td>
              <td className="p-3"><Link className="font-medium underline" href={base+"/"+row.id}>Open</Link></td>
            </tr>)}</tbody>
          </table></div>}
        <Pager path={base} index={skip} size={20} more={rows.length > 20} name="offset" extra={extra} />
      </CardContent>
    </Card>
  </>;
}
