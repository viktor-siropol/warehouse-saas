import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentUser } from "@/features/auth/get-current-user";
import { getProducts } from "@/features/products/api/get-products";
import { getUnitProfile } from "@/features/units/actions";
import { Editor } from "@/features/units/editor";

export default async function UnitsPage({ params, searchParams }: {
  params: Promise<{ organizationId: string }>; searchParams: Promise<{ product?: string }>;
}) {
  const { organizationId: org } = await params;
  const user = await getCurrentUser();
  const role = user.memberships.find(m => m.organization.id === org)?.role;
  if (!role) notFound();
  const products = await getProducts(org);
  const requested = (await searchParams).product;
  const product = products.find(p => p.id === requested);
  if (requested && !product) notFound();
  const profile = product ? await getUnitProfile(org, product.id) : null;
  const base = "/organizations/" + org + "/products";
  return <>
    <PageHeader title="Units & packaging" description="Define how products are ordered, received and shipped."
      actions={<Button asChild variant="outline"><Link href={base}>Back to products</Link></Button>} />
    <form method="get" action={base + "/units"} className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border p-5">
      <label className="grid gap-1 text-sm">Product
        <select name="product" required defaultValue={product?.id ?? ""} className="h-9 max-w-full rounded-md border bg-background px-3">
          <option value="">Select a product</option>
          {products.map(p => <option value={p.id} key={p.id}>{p.sku} · {p.name}</option>)}
        </select>
      </label>
      <Button type="submit">Open product</Button>
    </form>
    {product && <section className="space-y-3"><h2 className="text-lg font-semibold">{product.sku} · {product.name}</h2>
      <Editor key={product.id + "-" + (profile?.version ?? "new")} org={org} product={product.id} profile={profile}
        manager={product.isActive && ["OWNER","ADMIN","MANAGER"].includes(role)} />
    </section>}
  </>;
}
