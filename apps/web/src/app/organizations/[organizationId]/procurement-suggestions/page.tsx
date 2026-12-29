import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getProducts } from "@/features/products/api/get-products";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { getSuppliers } from "@/features/suppliers/api/get-suppliers";
import { getWarehouseInventory } from "@/features/inventory/api/get-warehouse-inventory";
import { getUnitProfile } from "@/features/units/actions";
import { PolicyForm, Suggestions } from "@/features/replenishment/forms";
import { authenticatedApiFetch, ApiError } from "@/lib/api/server-api";
import type { components } from "@/generated/openapi";

type Props = {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
async function readPolicy(path: string) {
  try { return await authenticatedApiFetch<components["schemas"]["PolicyViewDto"]>(path); }
  catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
function active(value: object) { return !("isActive" in value) || value.isActive === true; }

export default async function ProcurementPage({ params, searchParams }: Props) {
  const { organizationId: org } = await params;
  const q = await searchParams;
  const user = await getCurrentUser();
  const role = user.memberships.find(m => m.organization.id === org)?.role;
  if (!role || !["OWNER", "ADMIN", "MANAGER"].includes(role)) notFound();
  const root = "/organizations/" + org;
  const path = root + "/procurement-suggestions";
  const [warehouses, products, suppliers] = await Promise.all([getWarehouses(org), getProducts(org), getSuppliers(org)]);
  const warehouse = warehouses.filter(active).find(w => w.id === q.warehouse)?.id ?? "";
  const product = products.filter(active).find(p => p.id === q.product)?.id ?? "";
  if ((q.warehouse && !warehouse) || (q.product && !product)) notFound();
  const mode = q.mode === "all" ? "all" : "needed";
  const offset = typeof q.offset === "string" && /^\d{1,9}$/.test(q.offset) ? Number(q.offset) : 0;
  const query = new URLSearchParams({ warehouseId: warehouse, mode, limit: "25", offset: String(offset) });
  if (product) query.set("productId", product);
  const link = (n: number) => path + "?" + new URLSearchParams({ warehouse, product, mode, offset: String(n) });
  const inventory = root + "/warehouses/" + warehouse + "/inventory";
  const [page, policy, profile] = await Promise.all([
    warehouse ? authenticatedApiFetch<components["schemas"]["ProcurementPageDto"]>(path + "?" + query) : null,
    warehouse && product ? readPolicy(inventory + "/" + product + "/replenishment-policy") : null,
    warehouse && product ? getUnitProfile(org, product) : null,
  ]);
  const point = warehouse && product && !policy ? (await getWarehouseInventory(org, warehouse))
    .items.find(i => i.product.id === product)?.reorderPoint ?? "0" : "0";
  const select = "mt-1 block w-full rounded-md border bg-background px-3 py-2";
  return <>
    <PageHeader title="Procurement suggestions" description="Plan replenishment and create draft purchase orders."
      actions={<Link className="text-sm underline" href={root + "/purchase-orders"}>Purchase orders</Link>} />
    <div className="min-w-0 space-y-4">
      <form method="get" action={path} key={link(offset)} className="grid items-end gap-3 rounded-xl border bg-card p-5 text-sm md:grid-cols-4">
        <label>Warehouse<select required className={select} name="warehouse" defaultValue={warehouse}>
          <option value="">Select a warehouse</option>
          {warehouses.filter(active).map(w => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
        </select></label>
        <label>Product<select className={select} name="product" defaultValue={product}>
          <option value="">All products</option>
          {products.filter(active).map(p => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
        </select></label>
        <label>Show<select className={select} name="mode" defaultValue={mode}>
          <option value="needed">Needs attention</option><option value="all">All enabled policies</option>
        </select></label>
        <Button type="submit">Apply filters</Button>
      </form>
      {!warehouse && <p className="text-sm text-muted-foreground">Select a warehouse. Choose a product to create or edit a policy.</p>}
      {warehouse && product && <PolicyForm key={warehouse + product + (policy?.version ?? 0)}
        org={org} warehouse={warehouse} product={product} policy={policy} point={point} profile={profile} />}
      {page && <Suggestions key={link(offset) + JSON.stringify(page.items)} org={org} warehouse={warehouse} rows={page.items}
        suppliers={suppliers.filter(active).map(s => ({ id: s.id, name: s.name }))} />}
      {page && <nav className="flex gap-4 text-sm underline">
        {offset > 0 && <Link href={link(Math.max(0, offset - 25))}>Previous</Link>}
        {page.hasMore && <Link href={link(offset + 25)}>Next</Link>}
      </nav>}
    </div>
  </>;
}
