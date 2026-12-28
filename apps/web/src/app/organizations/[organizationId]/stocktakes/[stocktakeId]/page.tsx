import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getWarehouses } from "@/features/warehouses/api/get-warehouses";
import { detail, history, lines, membership, offset, review } from "@/features/stocktakes/api";
import { Operation, Refresh } from "@/features/stocktakes/controls";
import { date, Pager, Status, words } from "@/features/stocktakes/common";

export default async function StocktakePage({ params, searchParams }: {
  params: Promise<{ organizationId: string; stocktakeId: string }>;
  searchParams: Promise<{ offset?: string; history?: string }>;
}) {
  const { organizationId: org, stocktakeId: id } = await params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) notFound();
  const { manager, base } = await membership(org);
  const query = await searchParams;
  const skip = offset(query.offset), eventSkip = offset(query.history);
  const path = base + "/" + id;
  const [session, warehouses, page, events] = await Promise.all([
    detail(path), getWarehouses(org), lines(path, skip), manager ? history(path, eventSkip) : Promise.resolve([]),
  ]);
  const { status, version } = session;
  const intent = { org, id, version };
  const warehouse = warehouses.find(w => w.id === session.warehouseId);
  const counting = status === "IN_PROGRESS";
  const reviewing = manager && (status === "SUBMITTED" || status === "APPROVED");
  const totals = reviewing ? await review(path, skip ? await lines(path, 0) : page, version) : null;
  if (page.version !== version || (reviewing && !totals)) {
    return <div role="alert" className="space-y-3"><p>The session changed during loading. Refresh before continuing.</p><Refresh /></div>;
  }
  const done = page.total - page.remaining;
  const percent = page.total ? Math.round(done / page.total * 100) : 0;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link href={base} className="text-sm underline">← All stocktakes</Link><Refresh />
    </div>
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{warehouse?.name ?? "Warehouse"} · Stocktake</h1>
        <span data-testid="stocktake-status"><Status value={status} /></span>
      </div>
      <p className="break-all text-sm text-muted-foreground">{id} · Version {version} · {date(session.createdAt)}</p>
    </div>
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Count progress</h2>
          <span data-testid="count-progress" className="text-sm tabular-nums">{done} / {page.total} counted · {percent}%</span>
        </div>
        <progress className="block h-2 w-full accent-emerald-600" value={done} max={page.total || 1} aria-label="Count progress" />
        {status === "DRAFT" && <p className="text-sm">Starting takes a snapshot of positive stock across the warehouse. Avoid stock movements until reconciliation.</p>}
        {counting && <p className="text-sm">Save each line before submitting. Enter 0 for missing stock. A blank field means uncounted.</p>}
        {status === "RECONCILED" && <p className="text-sm">Inventory reconciled {session.reconciledAt && date(session.reconciledAt)}. This session is closed.</p>}
        {status === "CANCELLED" && <p className="text-sm">Cancelled. No inventory adjustments were posted by this session.</p>}
        <div className="flex flex-wrap gap-3">
          {manager && status === "DRAFT" && <Operation intent={{ ...intent, op: "start" }} label="Start stocktake" />}
          {counting && <Operation intent={{ ...intent, op: "submit" }} label="Submit counts" disabled={page.remaining !== 0 || !page.total} />}
          {manager && ["DRAFT","IN_PROGRESS","SUBMITTED","APPROVED"].includes(status) &&
            <Operation intent={{ ...intent, op: "cancel" }} label="Cancel stocktake" confirmText="Cancel this stocktake? Its counts will remain read-only." />}
        </div>
      </CardContent>
    </Card>
    {status !== "DRAFT" && <Card className="min-w-0">
      <CardHeader><CardTitle>Stocktake lines</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground"><tr>{["Product / SKU","Location","Lot / Serial","Expected","Counted","Difference","Action"].map(h =>
              <th className="whitespace-nowrap px-3 py-2" key={h}>{h}</th>)}</tr></thead>
            <tbody>{page.items.map(row => {
              const diff = row.difference;
              const line = { ...intent, line: row.id, lineVersion: row.version };
              return <tr className="border-t" key={row.id}>
                <td className="p-3"><strong>{row.productName}</strong><div className="font-mono text-xs">{row.sku}</div></td>
                <td className="p-3">{row.locationCode}</td>
                <td className="p-3">{row.lotCode ?? "—"}<div className="font-mono text-xs">{row.serialNumber}</div></td>
                <td className="p-3 tabular-nums">{row.expectedQuantity}</td>
                <td className="p-3 tabular-nums">{row.countedQuantity ?? "Uncounted"}</td>
                <td className={"p-3 font-semibold tabular-nums " + (diff === null || diff === "0" ? "" :
                  diff.startsWith("-") ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>
                  {diff === null ? "—" : diff === "0" || diff.startsWith("-") ? diff : "+" + diff}
                </td>
                <td className="min-w-56 p-3">
                  {counting ? <Operation key={row.version} intent={{ ...line, op: "count" }} label="Save count">
                    <Input className="w-28" aria-label={"Count " + row.sku} name="countedQuantity" required
                      inputMode="decimal" maxLength={19} defaultValue={row.countedQuantity ?? ""}
                      pattern={row.serialId ? "[01]" : "(0|[1-9][0-9]{0,14})([.,][0-9]{1,3})?"}
                      title={row.serialId ? "Enter 0 or 1" : "Up to three decimal places"} />
                  </Operation> : manager && status === "SUBMITTED" ?
                    <Operation intent={{ ...line, op: "recount" }} label="Request recount" confirmText="Clear this count and return the session to counting?" /> : "—"}
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        {!page.items.length && <p>No lines on this page.</p>}
        <Pager path={path} index={skip} size={100} more={skip + page.items.length < page.total} name="offset" extra={{ history: String(eventSkip) }} />
      </CardContent>
    </Card>}
    {totals && <Card>
      <CardHeader><CardTitle>Review all lines</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {[["Shortages",totals.short],["Surpluses",totals.surplus],["Matched",page.total-totals.short-totals.surplus]].map(([label,n]) =>
            <div className="rounded-lg border p-4" key={label}><div className="text-sm text-muted-foreground">{label}</div><strong className="text-2xl">{n}</strong></div>)}
        </div>
        {status === "SUBMITTED" ? <>
          <p className="text-sm">Approval locks the counts. Request a recount first if a line needs correction.</p>
          <Operation intent={{ ...intent, op: "approve" }} label="Approve counts" confirmText="Approve the submitted counts? Inventory will not change yet." />
        </> : <Operation intent={{ ...intent, op: "reconcile" }} label="Reconcile inventory" confirmText="Post these inventory adjustments now? This cannot be repeated.">
          <div className="grid w-full gap-3 text-sm">
            <label className="grid gap-1">Reason for reconciliation<Input name="reason" required maxLength={160} pattern=".*\S.*" /></label>
            {!!totals.losses.length && <p className="font-semibold text-destructive">Each confirmed missing serial will be marked DISPOSED.</p>}
            {totals.losses.map(row => <label key={row.id} className="flex items-center gap-2">
              <input type="checkbox" required name="disposeSerialIds" value={row.serialId ?? ""} />
              Confirm disposal of {row.serialNumber} · {row.sku} · {row.locationCode}
            </label>)}
            <label className="flex items-center gap-2"><input type="checkbox" name="confirmed" value="yes" required />I reviewed all differences and authorize these stock adjustments.</label>
          </div>
        </Operation>}
      </CardContent>
    </Card>}
    {manager && <Card>
      <CardHeader><CardTitle>Stocktake history</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {events.slice(0,10).map(e => <div key={e.id} className="flex flex-wrap justify-between gap-2 border-b pb-3 text-sm">
          <div><strong className="capitalize">{words(e.action.replace(/^STOCKTAKE_/, ""))}</strong> · v{e.version ?? "—"}
            {e.lineId && <p className="break-all">Line {e.lineId.slice(0,8)} · {e.previousQuantity ?? "—"} → {e.countedQuantity ?? "—"}</p>}
            {e.reason && <p className="break-words">{e.reason}</p>}
          </div>
          <div className="text-muted-foreground">{date(e.createdAt)}<p title={e.actorUserId ?? ""}>User {e.actorUserId?.slice(0,8) ?? "—"}</p></div>
        </div>)}
        <Pager path={path} index={eventSkip} size={10} more={events.length > 10} name="history" extra={{ offset: String(skip) }} />
      </CardContent>
    </Card>}
  </>;
}
