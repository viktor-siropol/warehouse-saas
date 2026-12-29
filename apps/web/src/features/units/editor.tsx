"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { submitUnit, type Profile, type Result } from "./actions";

const field = "block mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm";
type Props = { org: string; product: string; profile: Profile | null; manager: boolean };
type Package = Profile["packages"][number];

function UnitForm({ org, product, profile, op, pack }: Props & { op: "create" | "add" | "edit" | "preview"; pack?: Package }) {
  const [state, action, pending] = useActionState(submitUnit.bind(null, org, product), {} as Result);
  const title = { create: "Set base unit", add: "Add package", edit: "Save changes", preview: "Calculate" }[op];
  return <form action={action} data-testid={pack ? "edit-" + pack.code : op}
    className="flex flex-wrap items-end gap-4 text-sm">
    <input type="hidden" name="operation" value={op} />
    <input type="hidden" name="version" value={profile?.version ?? 0} />
    {op === "create" && <label>Base unit<input className={field} name="baseCode" required maxLength={16} placeholder="EA" /></label>}
    {op === "add" && <label>Package code<input className={field} name="code" required maxLength={16} placeholder="CASE" /></label>}
    {pack && <input type="hidden" name="id" value={pack.id} />}
    {(op === "add" || op === "edit") && <>
      <label>{profile?.baseCode} per package<input className={field} name="basePerUnit" required inputMode="decimal" placeholder="12" defaultValue={pack?.basePerUnit} /></label>
      <label className="py-2"><input type="checkbox" name="wholeOnly" defaultChecked={pack?.wholeOnly ?? true} /> Whole packages only</label>
      {pack && <label className="py-2"><input type="checkbox" name="isActive" defaultChecked={pack.isActive} /> Active</label>}
    </>}
    {op === "preview" && profile && <>
      <label>Quantity<input className={field} name="quantity" required inputMode="decimal" placeholder="2" /></label>
      <label>Unit<select className={field} name="code">
        <option>{profile.baseCode}</option>
        {profile.packages.filter(p => p.isActive).map(p => <option value={p.code} key={p.id}>{p.code}</option>)}
      </select></label>
      <label className="py-2"><input name="serialized" type="checkbox" /> Serialized</label>
    </>}
    <Button type="submit" disabled={pending}>{pending ? "Working…" : title}</Button>
    {state.error && <p className="w-full text-destructive" role="alert">{state.error}</p>}
    {state.message && <output className="rounded-md bg-muted px-3 py-2 font-semibold">{state.message}</output>}
  </form>;
}

export function Editor(props: Props) {
  const p = props.profile;
  const card = "space-y-4 rounded-xl border bg-card p-5";
  if (!p) return <section className={card}>
    <h2 className="font-semibold">No base unit configured</h2>
    <p className="text-sm text-muted-foreground">Choose the unit already used for this product. Existing quantities stay unchanged. The base unit cannot be changed later.</p>
    {props.manager && <UnitForm {...props} op="create" />}
  </section>;
  return <div className="space-y-5">
    <section className={card}><h2 className="font-semibold">Base unit · {p.baseCode}</h2>
      <p className="text-sm text-muted-foreground">Preview a conversion without changing stock.</p>
      <UnitForm {...props} op="preview" />
    </section>
    <section className={card}><h2 className="font-semibold">Packages ({p.packages.length})</h2>
      {props.manager && <UnitForm {...props} op="add" />}
      {p.packages.map(row => <article key={row.id} className="space-y-3 border-t pt-4">
        <h3 className="font-medium">1 {row.code} = {row.basePerUnit} {p.baseCode} · {row.isActive ? "Active" : "Inactive"}</h3>
        {props.manager ? <UnitForm {...props} op="edit" pack={row} /> : <p>{row.wholeOnly ? "Whole packages" : "Fractions allowed"}</p>}
      </article>)}
    </section>
  </div>;
}
