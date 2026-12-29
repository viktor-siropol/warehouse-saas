"use client";

import { useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { components } from "@/generated/openapi";
import { saveProcurement } from "./actions";

type S = components["schemas"];
type Scope = { org: string; warehouse: string };
const input = "mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm";
const panel = "space-y-4 rounded-xl border bg-card p-5 text-sm";
const subscribe = () => () => {};
function useSave({ org, warehouse }: Scope) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof saveProcurement>>>({});
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [pending, start] = useTransition();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setResult({});
    start(async () => {
      try { setResult(await saveProcurement(org, warehouse, data)); }
      catch { setResult({ error: "Connection lost. Verify the result before retrying." }); }
    });
  }
  return { submit, result, pending: pending || !ready };
}

export function PolicyForm(props: Scope & {
  product: string; policy: S["PolicyViewDto"] | null; point: string; profile: S["UnitProfileViewDto"] | null;
}) {
  const { policy, product, profile, point } = props;
  const { submit, pending, result } = useSave(props);
  const packs = profile?.packages.filter(p => p.isActive) ?? [];
  const fields = [
    ["reorderPoint", "Reorder point", policy?.reorderPoint ?? point],
    ["safetyStock", "Safety stock", policy?.safetyStock ?? "0"],
    ["dailyDemand", "Daily demand", policy?.dailyDemand ?? "0"],
    ["leadTimeDays", "Lead time (days)", String(policy?.leadTimeDays ?? 0)],
    ["targetStock", "Target stock", policy?.targetStock ?? ""],
  ] as const;
  return <form className={panel} onSubmit={submit}>
    <h2 className="font-semibold">Replenishment policy · {policy ? "v" + policy.version : "New"}</h2>
    <p className="text-muted-foreground">Use base units. A zero reorder point disables suggestions. Set a target above the threshold.</p>
    <input type="hidden" name="operation" value="policy" />
    <input type="hidden" name="product" value={product} />
    <input type="hidden" name="version" value={policy?.version ?? 0} />
    <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-3">
      {fields.map(([name, label, value]) => <label key={name}>{label}
        <input required name={name} defaultValue={value} inputMode="decimal" className={input}
          pattern={name === "leadTimeDays" ? "[0-9]+" : "[0-9]+([.,][0-9]{1,3})?"} />
      </label>)}
      <label>Purchase unit<select className={input} name="packageCode" defaultValue={policy?.packageCode ?? ""}>
        <option value="">{profile?.baseCode ?? "Base unit"}</option>
        {policy?.packageCode && !packs.some(p => p.code === policy.packageCode) &&
          <option value={policy.packageCode}>{policy.packageCode} (unavailable)</option>}
        {packs.map(p => <option key={p.code} value={p.code}>{p.code} × {p.basePerUnit}</option>)}
      </select></label>
    </fieldset>
    <Button disabled={pending} type="submit">Save policy</Button>
    {result.error && <p role="alert" className="text-destructive">{result.error}</p>}
  </form>;
}

export function Suggestions(props: Scope & { rows: S["ProcurementLineDto"][]; suppliers: { id: string; name: string }[] }) {
  const { rows, suppliers, org, warehouse } = props;
  const { submit, result, pending } = useSave(props);
  const [selected, setSelected] = useState<string[]>([]);
  const root = "/organizations/" + org;
  const draft = result.draft;
  if (draft) return <div role="status" className={panel}>
    <p>{draft.status} · {draft.number} · {draft.itemCount} line(s) · {draft.currency}</p>
    <Link className="underline" href={root + "/purchase-orders/" + draft.id}>Open draft</Link>
  </div>;
  if (!rows.length) return <p className={panel}>No matching suggestions. Select a product to configure its policy or show all enabled policies.</p>;
  return <form onSubmit={submit} className={panel}>
    <input type="hidden" name="operation" value="draft" />
    <h2 className="font-semibold">Purchase suggestions</h2>
    <p className="text-muted-foreground">Incoming includes all outstanding confirmed quantities. Delivery dates are unavailable. Costs apply to one purchase unit.</p>
    <fieldset disabled={pending} className="min-w-0 space-y-4">
      {rows.map(r => {
        const id = r.productId;
        const chosen = selected.includes(id);
        const eligible = r.reason === "REORDER" && !!r.suggestedQuantity;
        return <article key={id} className="rounded-lg border p-4" data-testid={"suggestion-" + id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" name="selected" value={id} checked={chosen} disabled={!eligible}
                onChange={e => setSelected(e.target.checked ? [...selected, id] : selected.filter(x => x !== id))} />
              {r.sku} · {r.productName}
            </label>
            <span className="rounded-md bg-muted px-2 py-1 text-xs">{r.reason}</span>
            <Link className="underline" href={root + "/procurement-suggestions?warehouse=" + warehouse + "&product=" + id}>Edit policy</Link>
          </div>
          <dl className="my-4 grid grid-cols-3 gap-3 sm:grid-cols-5">
            {Object.entries({ Stock: r.quantity, Reserved: r.reservedQuantity, Excluded: r.excluded, Available: r.available,
              Incoming: r.incoming, Projected: r.projected, Threshold: r.threshold, Target: r.targetStock, Suggested: r.suggestedQuantity ?? "—" })
              .map(([k,v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-all font-mono">{v}</dd></div>)}
          </dl>
          {r.packageCode && <p>{r.packageCount ?? "—"} × {r.packageCode} · {r.basePerUnit ?? "—"} base units each</p>}
          {chosen && <>
            <input type="hidden" name={"version-" + id} value={r.version} />
            <input type="hidden" name={"qty-" + id} value={r.suggestedQuantity ?? ""} />
            <input type="hidden" name={"pack-" + id} value={r.packageCode ?? ""} />
            <input type="hidden" name={"size-" + id} value={r.basePerUnit ?? ""} />
            <label className="mt-2 block max-w-xs">Cost per {r.packageCode ?? "base unit"}
              <input required name={"cost-" + id} inputMode="decimal" className={input} />
            </label>
          </>}
        </article>;
      })}
      <div className="flex flex-wrap items-end gap-3">
        <label>Supplier<select required name="supplierId" defaultValue="" className={input}>
          <option value="">Select a supplier</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>
        <label>Currency<input name="currency" defaultValue="PLN" className={input + " max-w-24"} pattern="[A-Za-z]{3}" required /></label>
        <Button type="submit" disabled={!selected.length || !suppliers.length || pending}>Create purchase draft</Button>
      </div>
      {!suppliers.length && <Link className="underline" href={root + "/suppliers"}>Add an active supplier</Link>}
    </fieldset>
    {result.error && <p role="alert" className="text-destructive">{result.error}</p>}
  </form>;
}
