import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/server-api";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getProducts } from "@/features/products/api/get-products";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { getBarcodes, lookupBarcode } from "@/features/location-workflow/api";
import { barcodeOperation } from "@/features/location-workflow/actions";
import { ActionForm } from "@/features/location-workflow/action-form";
import { Field, selectClass } from "@/features/location-workflow/fields";
import type { BarcodeLookup } from "@/features/location-workflow/types";

export default async function BarcodesPage({ params, searchParams }: {
  params: Promise<{ organizationId: string }>;
  searchParams: Promise<{ product?: string; scan?: string; warehouse?: string }>;
}) {
  const { organizationId: org } = await params;
  const query = await searchParams;
  const [products, user, warehouses] = await Promise.all([getProducts(org), getCurrentUser(), getWarehouses(org)]);
  const membership = user.memberships.find(row => row.organization.id === org);
  const canManage = membership !== undefined && membership.role !== "WORKER";
  const warehouse = warehouses.find(row => row.id === query.warehouse && row.isActive);
  const path = `/organizations/${org}/products/barcodes`;
  const scan = typeof query.scan === "string" ? query.scan.trim() : "";
  let result: BarcodeLookup | null = null;
  let error: string | null = null;
  if (scan) {
    try { result = await lookupBarcode(org, scan); }
    catch (e) { if (e instanceof ApiError) error = e.message; else throw e; }
  }
  const product = products.find(row => row.id === (result?.product.id ?? query.product));
  const barcodes = product ? await getBarcodes(org, product.id) : [];
  return <>
    <PageHeader title="Product barcodes" description="Look up products using barcode or decoded QR values."
      actions={<Button asChild variant="outline"><Link href={`/organizations/${org}/products`}>Products</Link></Button>} />
    <Card><CardHeader><CardTitle className="text-base">Scan or enter barcode</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <form action={path} method="get" className="space-y-3">
          {warehouse && <input type="hidden" name="warehouse" value={warehouse.id} />}
          <Field label="Scan barcode"><Input name="scan" defaultValue={scan} autoComplete="off" maxLength={128} required /></Field>
          <Button type="submit">Look up barcode</Button>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <div role="status" className="rounded-md border p-3 space-y-2">
          <p className="font-medium">{result.product.sku} — {result.product.name}</p>
          <p className="font-mono text-sm">{result.value}</p>
          {warehouse && <Button asChild variant="outline"><Link href={`/organizations/${org}/warehouses/${warehouse.id}/locations?${new URLSearchParams({ product: result.product.id })}`}>Use product in location operations</Link></Button>}
        </div>}
      </CardContent>
    </Card>
    <Card><CardHeader><CardTitle className="text-base">Manage product codes</CardTitle></CardHeader><CardContent className="space-y-4">
      <form action={path} method="get" className="space-y-3">
        {warehouse && <input type="hidden" name="warehouse" value={warehouse.id} />}
        <Field label="Select product"><select name="product" className={selectClass} defaultValue={product?.id ?? ""} required>
          <option value="">Select product</option>{products.map(row => <option key={row.id} value={row.id}>{row.sku} — {row.name}</option>)}
        </select></Field><Button type="submit">Load barcodes</Button>
      </form>
      {product && <>
        <h3 className="font-medium">{product.sku} — {product.name}</h3>
        <Button asChild variant="outline"><Link href={`/organizations/${org}/products/lots?${new URLSearchParams({ product: product.id, ...(warehouse ? { warehouse: warehouse.id } : {}) })}`}>Manage product lots</Link></Button>
        {barcodes.length === 0 && <p className="text-sm text-muted-foreground">No barcodes assigned</p>}
        {barcodes.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-2">
          <code>{row.value}</code>
          {canManage && <ActionForm action={barcodeOperation.bind(null, org, product.id, "remove", row.id)} submit="Remove barcode" />}
        </div>)}
        {canManage && <ActionForm key={product.id} action={barcodeOperation.bind(null, org, product.id, "add", null)} submit="Add barcode">
          <Field label="New barcode"><Input name="value" maxLength={128} required autoComplete="off" /></Field>
        </ActionForm>}
      </>}
    </CardContent></Card>
  </>;
}
