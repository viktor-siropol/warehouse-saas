import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getProducts } from "@/features/products/api/get-products";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { getLocations } from "@/features/location-workflow/api";
import { ActionForm } from "@/features/location-workflow/action-form";
import { Field, selectClass } from "@/features/location-workflow/fields";
import { getSerials, getSerial, getSerialHistory, getSerialReturns } from "@/features/serial-workflow/api";
import { returnOperation } from "@/features/serial-workflow/actions";

const isId = (value?: string): value is string =>
  Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));

export default async function SerialPage({ params, searchParams }: {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<{ product?: string; serial?: string; number?: string; offset?: string; history?: string; list?: string }>;
}) {
  const { organizationId: org } = await params;
  const query = await searchParams;
  const [products, user] = await Promise.all([getProducts(org), getCurrentUser()]);
  const role = user.memberships.find(row => row.organization.id === org)?.role;
  const canManage = Boolean(role && role !== "WORKER");
  const canReceive = Boolean(role);
  const path = `/organizations/${org}/products/serials`;
  const product = products.find(row => row.id === query.product);
  const number = (query.number ?? "").trim().slice(0, 128);
  const offset = Math.min(1000000, Math.max(0, Math.floor(Number(query.offset) || 0)));
  const historyOffset = Math.min(1000000, Math.max(0, Math.floor(Number(query.history) || 0)));
  const listOffset = Math.min(1000000, Math.max(0, Math.floor(Number(query.list) || 0)));
  const serials = product ? await getSerials(org, product.id, number, listOffset) : [];
  const serial = product && isId(query.serial) ? await getSerial(org, product.id, query.serial) : null;
  const [history, returns, warehouses] = serial && product
    ? await Promise.all([
      getSerialHistory(org, product.id, serial.id, historyOffset),
      canManage ? getSerialReturns(org, product.id, serial.id, offset) : Promise.resolve([]),
      canManage ? getWarehouses(org) : Promise.resolve([]),
    ]) : [[], [], []];
  const shipment = historyOffset === 0 ? history.find(event => event.action === "PRODUCT_SERIAL_SHIPPED") : undefined;
  const locationOptions = new Map<string, { id: string; code: string }[]>();
  if (canManage) {
    const ids = [...new Set(returns.filter(row => row.status === "RECEIVED").map(row => row.warehouseId))];
    for (const id of ids) {
      if (!warehouses.some(row => row.id === id && row.isActive)) continue;
      const locations = await getLocations(org, id);
      locationOptions.set(id, locations.filter(row => row.isActive && row.kind === "STORAGE" && row.code !== "__SYSTEM_UNALLOCATED__"));
    }
  }
  const link = (extra: Record<string, string>) => `${path}?${new URLSearchParams({
    ...(product ? { product: product.id } : {}), ...(serial ? { serial: serial.id } : {}),
    ...(number ? { number } : {}), ...(listOffset ? { list: String(listOffset) } : {}),
    ...(historyOffset ? { history: String(historyOffset) } : {}), ...(offset ? { offset: String(offset) } : {}), ...extra,
  })}`;

  return <>
    <PageHeader title="Serial numbers & returns" description="Trace individual units and manage authorized returns."
      actions={<Button asChild variant="outline"><Link href={`/organizations/${org}/products`}>Products</Link></Button>} />
    <Card><CardHeader><CardTitle className="text-base">Find serial numbers</CardTitle></CardHeader>
      <CardContent>
        <form action={path} method="get" className="space-y-3">
          <Field label="Product"><select name="product" className={selectClass} required defaultValue={product?.id ?? ""}>
            <option value="">Select product</option>
            {products.map(row => <option key={row.id} value={row.id}>{row.sku} — {row.name}</option>)}
          </select></Field>
          <Field label="Exact serial number (optional)"><Input name="number" maxLength={128} defaultValue={number} /></Field>
          <Button type="submit">Load serials</Button>
        </form>
        {product && <div className="mt-4 flex flex-wrap gap-2">
          {serials.map(row => <Button asChild key={row.id} variant={serial?.id === row.id ? "default" : "outline"}>
            <Link href={link({ serial: row.id })}>{row.serialNumber} · {row.status}</Link>
          </Button>)}
          {serials.length === 0 && <p>No matching serial numbers.</p>}
          {serials.length === 100 && <Link className="underline" href={link({ list: String(listOffset + 100) })}>Next serials</Link>}
          {listOffset > 0 && <Link className="underline" href={link({ list: "0" })}>First serials</Link>}
        </div>}
      </CardContent>
    </Card>
    {serial && product && <>
      <Card><CardHeader><CardTitle className="text-base">{serial.serialNumber} · {serial.status}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p>Product: {product.sku} — {product.name}</p>
          <p>Warehouse: {serial.warehouseId ?? "Outside stock"}</p>
          <p>Location: {serial.locationId ?? "—"}</p>
          <p>Lot: {serial.lotId ?? "—"}</p>
        </CardContent>
      </Card>
      {canManage && <Card><CardHeader><CardTitle className="text-base">Return authorization</CardTitle></CardHeader>
        <CardContent>
          {serial.status === "SHIPPED" && shipment
            ? <ActionForm action={returnOperation.bind(null, org, product.id, serial.id, null, "authorize")} submit="Authorize return">
              <input type="hidden" name="shipmentEventId" value={shipment.id} />
              <p className="text-sm">Shipment event {shipment.id}</p>
              <Field label="Return reason"><Input name="reason" required maxLength={500} /></Field>
            </ActionForm>
            : <p className="text-sm text-muted-foreground">A shipped serial with a shipment event is required.</p>}
          {serial.status === "SHIPPED" && historyOffset > 0 &&
            <Link className="underline" href={link({ history: "0" })}>Latest shipment history</Link>}
          {serial.status === "SHIPPED" && !shipment && history.length === 100 && historyOffset === 0 &&
            <Link className="underline" href={link({ history: String(historyOffset + 100) })}>Older history</Link>}
        </CardContent>
      </Card>}
      {canManage && <Card><CardHeader><CardTitle className="text-base">Return cases</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {returns.length === 0 && <p>No return cases.</p>}
          {returns.map(row => <section key={row.id} className="space-y-3 rounded-md border p-3">
            <h3 className="font-medium">{row.status} · {row.id}</h3>
            <p>{row.reason}</p>
            <p className="text-sm">Shipment: {row.shipmentEventId}</p>
            {row.status === "AUTHORIZED" && canReceive &&
              <ActionForm action={returnOperation.bind(null, org, product.id, serial.id, row.id, "receive")} submit="Receive return" />}
            {row.status === "RECEIVED" && <>
              {Boolean(locationOptions.get(row.warehouseId)?.length) ?
                <ActionForm action={returnOperation.bind(null, org, product.id, serial.id, row.id, "restock")} submit="Restock unit">
                  <Field label="Storage location"><select name="locationId" required defaultValue="" className={selectClass}>
                    <option value="">Select storage</option>
                    {locationOptions.get(row.warehouseId)?.map(location => <option key={location.id} value={location.id}>{location.code}</option>)}
                  </select></Field>
                </ActionForm> : <p>No active storage locations in the original warehouse.</p>}
              <ActionForm action={returnOperation.bind(null, org, product.id, serial.id, row.id, "dispose")} submit="Dispose returned unit" />
            </>}
          </section>)}
          {returns.length === 100 && <Link className="underline" href={link({ offset: String(offset + 100) })}>Older returns</Link>}
          {offset > 0 && <Link className="underline" href={link({ offset: "0" })}>Latest returns</Link>}
        </CardContent>
      </Card>}
      <Card><CardHeader><CardTitle className="text-base">Unit history</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {history.length === 0 && <p>No recorded events.</p>}
          {history.map(event => <div key={event.id} className="border-b pb-2">
            <p className="font-medium">{event.action}</p>
            <p className="text-sm text-muted-foreground">{event.createdAt}</p>
            <dl className="text-sm">{Object.entries(event.references ?? {}).map(([key, value]) =>
              <div key={key} className="break-all">{key} · {value}</div>)}</dl>
          </div>)}
          {history.length === 100 && <Link className="underline" href={link({ history: String(historyOffset + 100) })}>Older events</Link>}
          {historyOffset > 0 && <Link className="underline" href={link({ history: "0" })}>Latest events</Link>}
        </CardContent>
      </Card>
    </>}
  </>;
}
