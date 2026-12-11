import { cloneElement, useId, type ReactElement } from "react";
import { Input } from "@/components/ui/input";

export const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function Field({ label, children }: {
  label: string;
  children: ReactElement<{ id?: string }>;
}) {
  const fieldId = useId();

  return (
    <div className="block space-y-1 text-sm font-medium">
      <label htmlFor={fieldId} className="block">{label}</label>
      {cloneElement(children, { id: fieldId })}
    </div>
  );
}

export function QuantityField() {
  return <Field label="Quantity"><Input name="quantity" inputMode="decimal" pattern="[0-9]{1,15}([.][0-9]{1,3})?" placeholder="1.000" required /></Field>;
}
