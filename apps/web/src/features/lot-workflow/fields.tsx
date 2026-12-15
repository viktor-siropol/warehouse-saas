import { Field, selectClass } from "@/features/location-workflow/fields";
import { isUsable, type Lot } from "./types";
export function LotSelect({ lots, name = "lotId", usableOnly = true, label = "Lot (optional)" }: {
  lots: Lot[]; name?: string; usableOnly?: boolean; label?: string;
}) {
  return <Field label={label}><select name={name} className={selectClass} defaultValue="">
    <option value="">{usableOnly ? "No specific lot" : "Default allocation"}</option>
    {lots.filter(lot => !usableOnly || isUsable(lot)).map(lot => <option key={lot.id} value={lot.id}>
      {lot.code} · {lot.expiryDate ?? "No expiry"}{lot.recalledAt ? " · RECALLED" : ""}
    </option>)}
  </select></Field>;
}
