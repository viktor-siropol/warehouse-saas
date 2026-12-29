"use client";

import { useEffect, useRef, useState } from "react";
import { getUnitProfile, type Profile } from "./actions";

const style = "mt-1 block h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";

export function ProductUnitPicker({ org, products }: {
  org: string; products: { id: string; sku: string; name: string }[];
}) {
  const ref = useRef<HTMLSelectElement>(null);
  const revision = useRef(0);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [status, setStatus] = useState("");
  useEffect(() => {
    const form = ref.current?.form;
    function reset() {
      revision.current++;
      setProfile(null);
      setStatus("");
    }
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  async function change(product: string) {
    const current = ++revision.current;
    setProfile(null);
    setStatus(product ? "Loading units…" : "");
    if (!product) return;
    try {
      const result = await getUnitProfile(org, product);
      if (current !== revision.current) return;
      setProfile(result);
      setStatus("");
    } catch {
      if (current === revision.current) setStatus("Packages unavailable. Select the product again to retry.");
    }
  }
  return <div className="min-w-0 space-y-2 text-sm">
    <label className="block">Product
      <select className={style} name="productId" ref={ref} required onChange={e => void change(e.target.value)}>
        <option value="">Select product</option>
        {products.map(p => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
      </select>
    </label>
    {status && <p role="status">{status}</p>}
    {profile && <label className="block">Unit
      <select className={style} name="packageCode" key={profile.productId} defaultValue="">
        <option value="">{profile.baseCode} · base unit</option>
        {profile.packages.filter(p => p.isActive).map(p =>
          <option value={p.code} key={p.id}>{p.code} · {p.basePerUnit} {profile.baseCode}{p.wholeOnly ? " · whole only" : ""}</option>)}
      </select>
    </label>}
  </div>;
}
