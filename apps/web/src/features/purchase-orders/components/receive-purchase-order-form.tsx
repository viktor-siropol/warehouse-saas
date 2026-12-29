"use client";

import { OrderUnit } from "@/features/units/snapshot";
import { useActionState } from "react";
import { LotSelect } from "@/features/lot-workflow/fields";
import type { LotsByProduct } from "@/features/lot-workflow/types";
import type { Location } from "@/features/location-workflow/types";
import { Field, selectClass } from "@/features/location-workflow/fields";

import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";

import { Label } from "@/components/ui/label";

import { receivePurchaseOrderAction } from "../actions";

import type { ProcurementActionState, PurchaseOrderDetail } from "../types";

type Props = {
  organizationId: string;

  purchaseOrder: PurchaseOrderDetail;
  lots: LotsByProduct;
  receivingLocations: Location[];
};

const initialState: ProcurementActionState = {
  error: null,
  success: null,
};

export function ReceivePurchaseOrderForm({
  organizationId,
  purchaseOrder, lots, receivingLocations,
}: Props) {
  const receivableItems = purchaseOrder.items.filter(
    (item) => item.remainingQuantity !== "0",
  );

  const itemIds = receivableItems.map((item) => item.id);

  const action = receivePurchaseOrderAction.bind(
    null,
    organizationId,
    purchaseOrder.id,
    itemIds,
  );

  const [state, formAction, pending] = useActionState(action, initialState);

  return (
    <form action={formAction} className="space-y-4">
      <div className="space-y-3">
        {receivableItems.map((item) => (
          <div
            key={item.id}
            className="grid items-end gap-3 rounded-md border p-3 md:grid-cols-[1fr_180px]"
          >
            <div>
              <p className="text-sm font-medium">{item.product.name}</p>

              <p className="font-mono text-xs text-muted-foreground">
                {item.product.sku}
                {" · remaining "}
                {item.remainingQuantity}
              </p>
            </div>

            <div className="space-y-2">
              <Label>Receive</Label>

              <OrderUnit value={item.packageSnapshot} name={`unit-${item.id}`} />
            <Input name={`quantity-${item.id}`} placeholder="0.000" />
              <LotSelect lots={lots[item.product.id] ?? []} name={`lot-${item.id}`} />
              <Field label="Receiving location (optional)"><select name={`receiving-${item.id}`} className={selectClass} defaultValue="">
                <option value="">Unallocated stock</option>{receivingLocations.map(row => <option key={row.id} value={row.id}>{row.code}</option>)}
              </select></Field>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <Label>Delivery note</Label>

        <Input name="note" placeholder="Optional receiving note" />
      </div>

      {state.error && <p className="text-sm text-destructive">{state.error}</p>}

      {state.success && <p className="text-sm text-success">{state.success}</p>}

      <Button disabled={pending || receivableItems.length === 0}>
        {pending ? "Receiving..." : "Receive delivery"}
      </Button>
    </form>
  );
}
