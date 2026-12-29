import { OrderUnit } from "@/features/units/snapshot";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { SalesOrderDetail } from "@/features/sales-orders/types";
import { getLocations, getAllocations } from "./api";
import { salesOperation } from "./actions";
import { ActionForm } from "./action-form";
import { Field, QuantityField, selectClass } from "./fields";
import type { SalesOperation } from "./types";
import { getOrderLots } from "@/features/lot-workflow/api";
import { LotSelect } from "@/features/lot-workflow/fields";

const stages: Partial<Record<string, { operation: SalesOperation; destination: string; label: string }>> = {
  STORAGE: { operation: "pick", destination: "PICKING", label: "Pick stock" },
  PICKING: { operation: "pack", destination: "PACKING", label: "Pack stock" },
  PACKING: { operation: "stage", destination: "SHIPPING", label: "Stage for shipping" },
};

export async function SalesLocationPanel({ org, order, canReserve, canFulfill }: {
  org: string; order: SalesOrderDetail; canReserve: boolean; canFulfill: boolean;
}) {
  const [locations, allocations, lots] = await Promise.all([getLocations(org, order.warehouseId), getAllocations(org, order.id), getOrderLots(org, order.items.map(item => item.product.id))]);
  const physical = locations.filter(row => row.isActive && row.code !== "__SYSTEM_UNALLOCATED__");
  const storage = physical.filter(row => row.kind === "STORAGE");
  const shippingItems = order.items.filter(item => allocations.some(row => row.salesOrderItemId === item.id && row.locationKind === "SHIPPING"));
  return <Card><CardHeader><CardTitle className="text-base">Physical location workflow</CardTitle></CardHeader>
    <CardContent className="space-y-5">
      <p className="text-sm text-muted-foreground">Reserve from a storage bin, pick, pack, stage, then ship. Only shipping reduces the warehouse total.</p>
      {canReserve && storage.length > 0 && order.items.filter(item => Number(item.remainingToReserve) > 0).map(item =>
        <div key={item.id} className="rounded-md border p-3 space-y-2">
          <p className="font-medium">{item.product.sku} — {item.product.name}</p><p className="text-sm text-muted-foreground">Remaining to reserve: {item.remainingToReserve}</p>
          <ActionForm action={salesOperation.bind(null, org, order.id, order.warehouseId, "reserve", item.id, null)} submit="Reserve from location">
            <Field label="Storage location"><select name="locationId" className={selectClass} defaultValue="">
              <option value="">Any storage (named lot / FEFO only)</option>{storage.map(row => <option key={row.id} value={row.id}>{row.code} — {row.name}</option>)}
            </select></Field><LotSelect lots={lots[item.product.id] ?? []} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="fefo" value="true" />Automatic FEFO</label><OrderUnit value={item?.packageSnapshot} /><QuantityField />
          </ActionForm>
        </div>)}
      <h3 className="font-medium">Physical allocations</h3>
      {allocations.length === 0 && <p className="text-sm text-muted-foreground">No physical reservations.</p>}
      {allocations.map(row => {
        const item = order.items.find(item => item.id === row.salesOrderItemId);
        const stage = stages[row.locationKind];
        const targets = stage ? physical.filter(location => location.kind === stage.destination) : [];
        return <div key={`${row.salesOrderItemId}-${row.locationId}`} className="space-y-3 rounded-md border p-3">
          <p className="font-medium">{item?.product.sku ?? row.productId} · {row.locationCode} · {row.locationKind}</p>
          <p className="text-sm">Reserved here: {row.quantity}</p>
          {(row.lots ?? []).map(part => <p key={part.lotId} className="text-sm">Lot: {(lots[row.productId] ?? []).find(lot => lot.id === part.lotId)?.code ?? part.lotId} · {part.quantity}{(lots[row.productId] ?? []).find(lot => lot.id === part.lotId)?.recalledAt ? " · RECALLED" : ""}</p>)}
          {canFulfill && stage && targets.length > 0 && <ActionForm action={salesOperation.bind(null, org, order.id, order.warehouseId, stage.operation, row.salesOrderItemId, row.locationId)} submit={stage.label}>
            <Field label="Destination location"><select name="toLocationId" required className={selectClass} defaultValue="">
              <option value="">Select destination</option>{targets.map(location => <option key={location.id} value={location.id}>{location.code} — {location.name}</option>)}
            </select></Field>
            <LotSelect usableOnly={false} lots={(lots[row.productId] ?? []).filter(lot => row.lots?.some(part => part.lotId === lot.id))} label="Reserved lot (optional)" />
            <OrderUnit value={item?.packageSnapshot} /><QuantityField />
          </ActionForm>}
          {canFulfill && stage && targets.length === 0 && <p className="text-sm text-muted-foreground">Create an active {stage.destination} location first.</p>}
        </div>;
      })}
      {canFulfill && shippingItems.map(item => <div key={item.id} className="space-y-3 rounded-md border p-3">
        <p className="font-medium">Ship {item.product.sku}</p>
        <p className="text-sm text-muted-foreground">Only quantities staged in SHIPPING locations can be shipped.</p>
        <ActionForm action={salesOperation.bind(null, org, order.id, order.warehouseId, "ship", item.id, null)} submit="Ship stock">
          <LotSelect usableOnly={false} lots={(lots[item.product.id] ?? []).filter(lot => allocations.some(row => row.salesOrderItemId === item.id && row.locationKind === "SHIPPING" && row.lots?.some(part => part.lotId === lot.id)))} label="Reserved lot (optional)" />
          <OrderUnit value={item?.packageSnapshot} /><QuantityField /><Field label="Shipment note (optional)"><Input name="note" /></Field>
        </ActionForm>
      </div>)}
    </CardContent>
  </Card>;
}
