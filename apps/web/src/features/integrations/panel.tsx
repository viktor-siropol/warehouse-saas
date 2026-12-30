"use client";

import Link from "next/link";
import { useState, useRef, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { components } from "@/generated/openapi";
import { changeIntegration } from "./actions";

type Props = {
  org: string;
  keys: components["schemas"]["IntegrationKeyPageDto"] | null;
  hooks: components["schemas"]["WebhookPageDto"] | null;
  events: string[];
  offset: number;
};
const scopes = ["products:read", "warehouses:read", "inventory:read"];
const card = "space-y-3 rounded-xl border bg-card p-5 text-sm";
const input = "mt-1 block w-full rounded-md border bg-background px-3 py-2";
function Choices({ options, selected = [], name }: { options: string[]; selected?: string[]; name: string }) {
  return <fieldset className="flex flex-wrap gap-3">
    <legend className="mb-2 font-medium">{name === "events" ? "Events" : "Read permissions"}</legend>
    {options.map(s => <label key={s} className="flex items-center gap-2 break-all">
      <input type="checkbox" name={name} value={s} defaultChecked={selected.includes(s)} />{s}
    </label>)}
  </fieldset>;
}

export function IntegrationPanel({ org, keys, hooks, events, offset }: Props) {
  const [secret, setSecret] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const path = "/organizations/" + org + "/integrations";
  const page = (n: number) => path + "?tab=" + (keys ? "keys" : "hooks") + "&offset=" + n;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || secret) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const op = String(data.get("op"));
    if ((op === "rotate" || op === "revoke") &&
        !window.confirm("The current key will stop working immediately. Continue?")) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await changeIntegration(org, data);
      setSecret(result.secret ?? "");
      setMessage(result.error ?? "Saved");
      if (!result.error && (op === "create" || op === "subscribe")) form.reset();
    } catch {
      setMessage("Could not confirm the change. Refresh and verify before retrying.");
    } finally {
      lock.current = false;
      setBusy(false);
      notice.current?.focus();
    }
  }
  return <div className="min-w-0 space-y-4">
    <nav aria-label="Integration settings" className="flex gap-5 text-sm">
      <Link aria-current={keys ? "page" : undefined} className={keys ? "font-bold underline" : ""} href={path}>API keys</Link>
      <Link aria-current={hooks ? "page" : undefined} className={hooks ? "font-bold underline" : ""} href={path + "?tab=hooks"}>Webhooks</Link>
    </nav>
    <div ref={notice} tabIndex={-1} className="scroll-mt-24 outline-none">
      <p role="status" className="text-sm">{busy ? "Saving…" : message}</p>
      {secret && <div className={card}>
        <strong>Copy this secret now. You cannot retrieve it later.</strong>
        <code data-testid="new-secret" className="block select-all break-all rounded bg-muted p-3">{secret}</code>
        <Button type="button" onClick={() => setSecret("")}>Dismiss secret</Button>
      </div>}
    </div>
    <fieldset disabled={busy || !!secret} className="min-w-0 space-y-4">
      {keys && <>
        <form method="post" className={card} onSubmit={submit} data-testid="new-key">
          <h2 className="font-semibold">New API key</h2>
          <input type="hidden" name="op" value="create" />
          <label className="block">Key name<input className={input} name="name" required maxLength={100} /></label>
          <label className="block">Expires in days<input className={input} type="number" min={1} max={365} defaultValue={90} required name="days" /></label>
          <Choices options={scopes} name="scopes" />
          <Button type="submit">Create API key</Button>
        </form>
        {!keys.items.length && <p>No API keys yet.</p>}
        {keys.items.map(k => <article data-testid="key-row" key={k.id + k.prefix + k.scopes.join()} className={card}>
          <h2 className="break-all font-semibold">{k.name}</h2>
          <code className="break-all">{k.prefix}</code>
          <p>{k.revokedAt ? "Revoked" : "Expires: " + (k.expiresAt ?? "Never")} · Last used: {k.lastUsedAt ?? "Never"}</p>
          {!k.revokedAt && <>
            <form method="post" onSubmit={submit} className="space-y-3">
              <input type="hidden" name="op" value="scopes" />
              <input type="hidden" name="id" value={k.id} />
              <input type="hidden" name="prefix" value={k.prefix} />
              {k.scopes.map(s => <input type="hidden" key={s} name="previous" value={s} />)}
              <Choices options={scopes} selected={k.scopes} name="scopes" />
              <Button type="submit" variant="outline">Save permissions</Button>
            </form>
            <div className="flex flex-wrap gap-3">{["rotate", "revoke"].map(op =>
              <form method="post" key={op} onSubmit={submit}>
                <input type="hidden" name="op" value={op} />
                <input type="hidden" name="id" value={k.id} />
                <input type="hidden" name="prefix" value={k.prefix} />
                <Button type="submit" variant="outline">{op === "rotate" ? "Rotate key" : "Revoke key"}</Button>
              </form>)}</div>
          </>}
        </article>)}
      </>}
      {hooks && <>
        <form method="post" className={card} onSubmit={submit} data-testid="new-hook">
          <h2 className="font-semibold">New webhook</h2>
          <input type="hidden" name="op" value="subscribe" />
          <label className="block">Webhook name<input className={input} name="name" required maxLength={100} /></label>
          <label className="block">Approved HTTPS endpoint<input type="url" required maxLength={2048} className={input} name="endpoint" /></label>
          <Choices options={events} name="events" />
          <Button type="submit">Create webhook</Button>
        </form>
        {!hooks.items.length && <p>No subscriptions yet.</p>}
        {hooks.items.map(h => <article key={h.id + h.updatedAt} data-testid="hook-row" className={card}>
          <h2 className="break-all font-semibold">{h.name} · {h.isActive ? "Active" : "Paused"}</h2>
          <p className="break-all">{h.endpoint}</p>
          <form method="post" onSubmit={submit} className="space-y-3">
            <input type="hidden" name="id" value={h.id} />
            <input type="hidden" name="op" value="events" />
            <Choices options={events} selected={h.eventTypes} name="events" />
            <Button type="submit" variant="outline">Save events</Button>
          </form>
          <form method="post" onSubmit={submit}>
            <input type="hidden" name="id" value={h.id} />
            <input type="hidden" name="op" value={h.isActive ? "pause" : "resume"} />
            <Button type="submit" variant="outline">{h.isActive ? "Pause" : "Resume"}</Button>
          </form>
        </article>)}
      </>}
    </fieldset>
    <nav className="flex gap-5 text-sm underline" aria-label="Pagination">
      {offset > 0 && <Link href={page(Math.max(0, offset - 10))}>Previous</Link>}
      {(keys?.hasMore || hooks?.hasMore) && offset <= 999990 && <Link href={page(offset + 10)}>Next</Link>}
    </nav>
  </div>;
}
