import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { getProducts } from "@/features/products/api/get-products";
import { getLocations, getLocationStock } from "@/features/location-workflow/api";
import { warehouseOperation } from "@/features/location-workflow/actions";
import { ActionForm } from "@/features/location-workflow/action-form";
import { Field, QuantityField, selectClass } from "@/features/location-workflow/fields";

const kinds = ["RECEIVING", "STORAGE", "PICKING", "PACKING", "SHIPPING"];

export default async function LocationsPage({ params, searchParams }: {
  params: Promise<{ organizationId: string; warehouseId: string }>;
  searchParams: Promise<{ location?: string; product?: string }>;
}) {
  const { organizationId: org, warehouseId: warehouse } = await params;
  const query = await searchParams;
  const [warehouses, user, products, locations] = await Promise.all([
    getWarehouses(org), getCurrentUser(), getProducts(org), getLocations(org, warehouse),
  ]);
  const current = warehouses.find(row => row.id === warehouse);
  if (!current) notFound();
  const membership = user.memberships.find(row => row.organization.id === org);
  const canWrite = Boolean(membership && current.isActive);
  const canManage = canWrite && membership?.role !== "WORKER";
  const active = locations.filter(row => row.isActive);
  const selected = locations.find(row => row.id === query.location) ?? active[0] ?? locations[0];
  const stock = selected ? await getLocationStock(org, warehouse, selected.id) : [];
  const path = `/organizations/${org}/warehouses/${warehouse}/locations`;
  const selectedProduct = products.find(row => row.id === query.product && row.isActive);
  const destinations = active.filter(row => row.id !== selected?.id && row.kind === "STORAGE");
  const available = stock.filter(row => Number(row.availableQuantity) > 0 && products.some(product => product.id === row.productId && product.isActive));
  return (
    <>
      <PageHeader title="Warehouse locations" description={`${current.code} · ${current.name}`}
        actions={<div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href={`/organizations/${org}/warehouses/${warehouse}/inventory`}>Inventory</Link></Button>
          <Button asChild variant="outline"><Link href={`/organizations/${org}/products/barcodes?warehouse=${warehouse}`}>Scan barcode</Link></Button>
          <Button asChild variant="outline"><Link href={`/organizations/${org}/products/lots?${new URLSearchParams({ warehouse, ...(selectedProduct ? { product: selectedProduct.id } : {}) })}`}>Lot stock operations</Link></Button>
        </div>} />
      {canManage && <Card>
        <CardHeader><CardTitle className="text-base">Create location</CardTitle></CardHeader>
        <CardContent><ActionForm action={warehouseOperation.bind(null, org, warehouse, "create", null)} submit="Create location">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Location code"><Input name="code" required maxLength={64} /></Field>
            <Field label="Location name"><Input name="name" required maxLength={120} /></Field>
            <Field label="Location kind"><select name="kind" className={selectClass} defaultValue="STORAGE">{kinds.map(kind => <option key={kind}>{kind}</option>)}</select></Field>
          </div>
        </ActionForm></CardContent>
      </Card>}
      <Card><CardHeader><CardTitle className="text-base">Locations</CardTitle></CardHeader><CardContent className="space-y-3">
        {locations.length === 0 && <p className="text-sm text-muted-foreground">No locations yet. Create a receiving or storage location.</p>}
        <div className="flex flex-wrap gap-2">
          {locations.map(row => <Button key={row.id} asChild variant={selected?.id === row.id ? "default" : "outline"}>
            <Link href={`${path}?${new URLSearchParams({ location: row.id, ...(selectedProduct ? { product: selectedProduct.id } : {}) })}`}>
              {row.code === "__SYSTEM_UNALLOCATED__" ? "Unallocated stock" : row.code} · {row.kind}{row.isActive ? "" : " (inactive)"}
            </Link></Button>)}
        </div>
      </CardContent></Card>
      {selected && <>
        <Card><CardHeader><CardTitle className="text-base">{selected.name} · {selected.kind}</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {canManage && selected.code !== "__SYSTEM_UNALLOCATED__" &&
              <ActionForm key={`rename-${selected.id}`} action={warehouseOperation.bind(null, org, warehouse, "rename", selected.id)} submit="Rename location">
                <Field label="New location name"><Input name="name" defaultValue={selected.name} required maxLength={120} /></Field>
              </ActionForm>}
            {canManage && selected.code !== "__SYSTEM_UNALLOCATED__" && (
              selected.isActive && stock.some(row => Number(row.quantity) !== 0 || Number(row.reservedQuantity) !== 0)
                ? <p className="text-sm text-muted-foreground">Move all stock out before deactivating this location.</p>
                : <ActionForm key={`status-${selected.id}-${selected.isActive}`}
                    action={warehouseOperation.bind(null, org, warehouse, selected.isActive ? "deactivate" : "activate", selected.id)}
                    submit={selected.isActive ? "Deactivate location" : "Reactivate location"} />
            )}
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">
              <th className="p-2">SKU</th><th className="p-2">Product</th><th className="p-2">On hand</th><th className="p-2">Reserved</th><th className="p-2">Available</th>
            </tr></thead><tbody>
              {stock.map(row => <tr key={row.productId} className="border-b"><td className="p-2 font-mono">{row.sku}</td><td className="p-2">{row.productName}</td>
                <td className="p-2">{row.quantity}</td><td className="p-2">{row.reservedQuantity}</td><td className="p-2">{row.availableQuantity}</td></tr>)}
              {stock.length === 0 && <tr><td colSpan={5} className="p-2 text-muted-foreground">No stock in this location</td></tr>}
            </tbody></table></div>
          </CardContent>
        </Card>
        {canWrite && selected.isActive && selected.kind === "RECEIVING" && <Card>
          <CardHeader><CardTitle className="text-base">Receive into location</CardTitle></CardHeader>
          <CardContent><ActionForm key={`receive-${selected.id}-${selectedProduct?.id ?? ""}`} action={warehouseOperation.bind(null, org, warehouse, "receive", selected.id)} submit="Receive stock">
            <Field label="Product"><select name="productId" required className={selectClass} defaultValue={selectedProduct?.id ?? ""}>
              <option value="">Select product</option>{products.filter(row => row.isActive).map(row => <option key={row.id} value={row.id}>{row.sku} — {row.name}</option>)}
            </select></Field>
            <QuantityField /><Field label="Note (optional)"><Input name="note" /></Field>
          </ActionForm></CardContent>
        </Card>}
        {canWrite && selected.isActive && destinations.length > 0 && available.length > 0 && <Card>
          <CardHeader><CardTitle className="text-base">Putaway / move available stock</CardTitle></CardHeader>
          <CardContent><ActionForm key={`transfer-${selected.id}-${selectedProduct?.id ?? ""}`} action={warehouseOperation.bind(null, org, warehouse, "transfer", selected.id)} submit="Move stock">
            <Field label="Product to move"><select name="productId" required className={selectClass} defaultValue={available.some(row => row.productId === selectedProduct?.id) ? selectedProduct?.id : ""}>
              <option value="">Select product</option>{available.map(row => <option key={row.productId} value={row.productId}>{row.sku} — {row.availableQuantity} available</option>)}
            </select></Field>
            <Field label="Destination location"><select name="toLocationId" required className={selectClass} defaultValue="">
              <option value="">Select destination</option>{destinations.map(row => <option key={row.id} value={row.id}>{row.code} · {row.kind}</option>)}
            </select></Field><QuantityField />
          </ActionForm></CardContent>
        </Card>}
      </>}
    </>
  );
}
