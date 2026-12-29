type Snap = { code: string; baseCode: string; basePerUnit: string; orderedQuantity: string; unitCost?: string; unitPrice?: string };

function parse(value: unknown): Snap | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!["code","baseCode","basePerUnit","orderedQuantity"].every(k => typeof row[k] === "string")) return null;
  return value as Snap;
}

export function PackageNote({ value }: { value: unknown }) {
  const p = parse(value);
  if (!p) return null;
  return <span className="block text-xs text-muted-foreground" data-testid="package-note">
    {p.orderedQuantity} {p.code} × {String(p.unitPrice ?? p.unitCost ?? "—")} · 1 {p.code} = {p.basePerUnit} {p.baseCode}
  </span>;
}

export function OrderUnit({ value, name = "packageCode" }: { value: unknown; name?: string }) {
  const p = parse(value);
  if (!p) return null;
  return <label className="block text-sm">Quantity unit
    <select name={name} defaultValue="" className="mt-1 block h-9 w-full rounded-md border bg-background px-2 text-sm">
      <option value="">{p.baseCode} · base unit</option>
      <option value={p.code}>{p.code} · {p.basePerUnit} {p.baseCode}</option>
    </select>
  </label>;
}
