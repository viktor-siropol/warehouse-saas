import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getProducts } from "@/features/products/api/get-products";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { getLocations } from "@/features/location-workflow/api";
import { ActionForm } from "@/features/location-workflow/action-form";
import { Field, QuantityField, selectClass } from "@/features/location-workflow/fields";
import { getLots, getLotStock, getLotTrace } from "@/features/lot-workflow/api";
import { lotOperation } from "@/features/lot-workflow/actions";
import { isUsable } from "@/features/lot-workflow/types";

export default async function LotsPage({ params, searchParams }: {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<{ product?: string; lot?: string; warehouse?: string }>;
}) {
  const { organizationId: org } = await params;
  const query = await searchParams;
  const [products, warehouses, user] = await Promise.all([getProducts(org), getWarehouses(org), getCurrentUser()]);
  const membership = user.memberships.find(row => row.organization.id === org);
  const canManage = Boolean(membership && membership.role !== "WORKER");
  const path = `/organizations/${org}/products/lots`;
  const product = products.find(row => row.id === query.product);
  const lots = product ? await getLots(org, product.id) : [];
  const lot = lots.find(row => row.id === query.lot);
  const active = warehouses.filter(row => row.isActive);
  const warehouse = active.find(row => row.id === query.warehouse) ?? active[0];
  const [stock, trace, locations] = await Promise.all([
    product && lot ? getLotStock(org, product.id, lot.id) : [],
    product && lot && canManage ? getLotTrace(org, product.id, lot.id) : null,
    warehouse && lot ? getLocations(org, warehouse.id) : [],
  ]);
  const usable = lot ? isUsable(lot) : false;
  const canWrite = Boolean(membership && product?.isActive && warehouse);
  const storage = locations.filter(row => row.isActive && row.kind === "STORAGE" && row.code !== "__SYSTEM_UNALLOCATED__");
  const receiving = locations.filter(row => row.isActive && row.kind === "RECEIVING");
  const selectedStock = stock.filter(row => row.warehouseId === warehouse?.id && Number(row.availableQuantity) > 0);
  const href = (lotId: string) => `${path}?${new URLSearchParams({ product: product!.id, lot: lotId, ...(warehouse ? { warehouse: warehouse.id } : {}) })}`;
  return <>
    <PageHeader title="Product lots" description="Batch inventory, expiry, recall and traceability."
      actions={<Button asChild variant="outline"><Link href={`/organizations/${org}/products`}>Products</Link></Button>} />
    <Card><CardHeader><CardTitle className="text-base">Select product</CardTitle></CardHeader><CardContent className="space-y-3">
      <form method="get" action={path} className="space-y-3">
        {warehouse && <input type="hidden" name="warehouse" value={warehouse.id} />}
        <Field label="Product"><select name="product" className={selectClass} required defaultValue={product?.id ?? ""}>
          <option value="">Select product</option>{products.map(row => <option key={row.id} value={row.id}>{row.sku} — {row.name}</option>)}
        </select></Field><Button type="submit">Load lots</Button>
      </form>
      {product && <><p className="font-medium">{product.sku} — {product.name}</p>
        {lots.length === 0 && <p className="text-sm text-muted-foreground">No lots assigned.</p>}
        <div className="flex flex-wrap gap-2">{lots.map(row => <Button asChild key={row.id} variant={lot?.id === row.id ? "default" : "outline"}>
          <Link href={href(row.id)}>{row.code}{row.recalledAt ? " · RECALLED" : !isUsable(row) ? " · EXPIRED" : ""}</Link>
        </Button>)}</div>
        {canManage && product.isActive && <ActionForm key={product.id} action={lotOperation.bind(null, org, product.id, null, null, null, "create")} submit="Create lot">
          <Field label="Lot code"><Input name="code" required maxLength={128} /></Field>
          <Field label="Expiry date (optional)"><Input name="expiryDate" type="date" /></Field>
        </ActionForm>}
      </>}
    </CardContent></Card>
    {product && lot && <>
      <Card><CardHeader><CardTitle role="heading" aria-level={2} className="text-base">{lot.code} · {lot.recalledAt ? "RECALLED" : usable ? "ACTIVE" : "EXPIRED"}</CardTitle></CardHeader>
        <CardContent className="space-y-3"><p>Expiry: {lot.expiryDate ?? "No expiry"}</p>
          {lot.recalledAt && <p role="status">Recalled at: {lot.recalledAt}</p>}
          {trace && <p>On hand: {trace.quantity} · Reserved: {trace.reservedQuantity} · Usable by lot status: {trace.usableQuantity}</p>}
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Warehouse</th><th className="p-2">Location</th><th className="p-2">On hand</th><th className="p-2">Reserved</th><th className="p-2">Unreserved</th></tr></thead><tbody>
            {stock.map(row => <tr key={`${row.warehouseId}-${row.locationId}`} className="border-b"><td className="p-2">{row.warehouseCode}</td><td className="p-2">{row.locationCode}</td><td className="p-2">{row.quantity}</td><td className="p-2">{row.reservedQuantity}</td><td className="p-2">{row.availableQuantity}</td></tr>)}
          </tbody></table></div>{stock.length === 0 && <p>No stock recorded for this lot.</p>}
          <p className="text-sm text-muted-foreground">Unreserved stock is not necessarily usable or available for FEFO. Expired and recalled lots cannot be shipped.</p>
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">Lot stock operations</CardTitle></CardHeader><CardContent className="space-y-4">
        <form action={path} method="get" className="space-y-2"><input type="hidden" name="product" value={product.id}/><input type="hidden" name="lot" value={lot.id}/>
          <Field label="Warehouse"><select name="warehouse" className={selectClass} defaultValue={warehouse?.id ?? ""} required><option value="">Select warehouse</option>{active.map(row => <option key={row.id} value={row.id}>{row.code} — {row.name}</option>)}</select></Field>
          <Button type="submit">Load warehouse</Button></form>
        {canWrite && warehouse && <>
          {usable && <div className="space-y-3 rounded-md border p-3"><h3 className="font-medium">Receive lot</h3>
            <ActionForm key={`${lot.id}-${warehouse.id}-receive`} action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, null, "receive")} submit="Receive lot into unallocated stock"><QuantityField /></ActionForm>
            {receiving.map(row => <div key={row.id} className="border-t pt-3"><p>{row.code} · RECEIVING</p><ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, row.id, "receive")} submit={`Receive lot into ${row.code}`}><QuantityField /></ActionForm></div>)}
          </div>}
          {selectedStock.map(row => {
            const location = locations.find(entry => entry.id === row.locationId && entry.isActive);
            if (!location) return null;
            const targets = storage.filter(entry => entry.id !== row.locationId);
            const other = active.filter(entry => entry.id !== warehouse.id);
            return <div key={row.locationId} className="space-y-4 rounded-md border p-3"><h3 className="font-medium">{row.locationCode} · {row.availableQuantity} unreserved</h3>
              {targets.length > 0 && <ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, row.locationId, "putaway")} submit={`Move lot from ${row.locationCode}`}>
                <Field label="Destination location"><select name="toLocationId" required className={selectClass} defaultValue=""><option value="">Select storage location</option>{targets.map(entry => <option key={entry.id} value={entry.id}>{entry.code}</option>)}</select></Field><QuantityField /></ActionForm>}
              {usable && location.kind === "STORAGE" && <>
                <ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, row.locationId, "issue")} submit={`Issue lot from ${row.locationCode}`}><QuantityField /></ActionForm>
                {other.length > 0 && <ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, row.locationId, "transfer")} submit={`Transfer lot from ${row.locationCode}`}>
                  <Field label="Destination warehouse"><select name="toWarehouseId" className={selectClass} required defaultValue=""><option value="">Select warehouse (unallocated destination)</option>{other.map(entry => <option key={entry.id} value={entry.id}>{entry.code}</option>)}</select></Field><QuantityField /></ActionForm>}
              </>}
              {canManage && <ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, row.locationId, "adjust")} submit={`Adjust lot in ${row.locationCode}`}>
                <Field label="Delta"><Input name="delta" required placeholder={usable ? "-1.000 or 2.000" : "-1.000"} /></Field><Field label="Reason"><Input name="note" required minLength={3} maxLength={500}/></Field></ActionForm>}
            </div>;
          })}
          {canManage && usable && <ActionForm action={lotOperation.bind(null, org, product.id, lot.id, warehouse.id, null, "adjust")} submit="Adjust lot in unallocated stock">
            <Field label="Delta"><Input name="delta" required placeholder="2.000" /></Field><Field label="Reason"><Input name="note" required minLength={3} maxLength={500}/></Field></ActionForm>}
        </>}
      </CardContent></Card>
      {canManage && !lot.recalledAt && <Card><CardHeader><CardTitle className="text-base">Recall lot</CardTitle></CardHeader><CardContent>
        <ActionForm key={lot.id} action={lotOperation.bind(null, org, product.id, lot.id, null, null, "recall")} submit="Recall lot">
          <p className="text-sm text-destructive">Permanent recall. Stock remains in inventory, but further sales operations are blocked. Existing reservations are not automatically released.</p>
          <Field label="Recall reason"><Input name="reason" required maxLength={500} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirmRecall" value="yes" required/>Confirm permanent recall</label>
        </ActionForm>
      </CardContent></Card>}
      {trace && <Card><CardHeader><CardTitle className="text-base">Lot traceability</CardTitle></CardHeader><CardContent className="space-y-4">
        <h3 className="font-medium">Affected active reservations</h3>{trace.allocations.length === 0 && <p>No active lot reservations.</p>}
        {trace.allocations.map(row => <div key={`${row.salesOrderItemId}-${row.locationId}`} className="border-b py-2"><Link className="underline" href={`/organizations/${org}/sales-orders/${row.salesOrderId}`}>{row.salesOrderNumber}</Link> · {row.customerName} · {row.locationCode} · {row.quantity} · {row.salesOrderStatus}</div>)}
        <h3 className="font-medium">Recorded events</h3>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Date / event</th><th className="p-2">Quantity</th><th className="p-2">Supplier / purchase</th><th className="p-2">Customer / sale</th><th className="p-2">Reason / locations</th></tr></thead><tbody>
          {trace.events.map((event, index) => <tr key={`${event.eventId}-${index}`} className="border-b"><td className="p-2">{event.createdAt}<br/>{event.action}</td><td className="p-2">{event.quantity ?? event.delta ?? "—"}</td>
            <td className="p-2">{event.supplierName}{event.purchaseOrderId && <><br/><Link className="underline" href={`/organizations/${org}/purchase-orders/${event.purchaseOrderId}`}>{event.purchaseOrderNumber}</Link></>}</td>
            <td className="p-2">{event.customerName}{event.salesOrderId && <><br/><Link className="underline" href={`/organizations/${org}/sales-orders/${event.salesOrderId}`}>{event.salesOrderNumber}</Link></>}</td>
            <td className="p-2 break-all">{event.reason}{event.fromLocationId && <p>From: {event.fromLocationId}</p>}{event.toLocationId && <p>To: {event.toLocationId}</p>}{event.locationId && <p>Location: {event.locationId}</p>}</td></tr>)}
        </tbody></table></div>
      </CardContent></Card>}
    </>}
  </>;
}
