"use client";

import { useActionState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { mutate, type Intent, type Result } from "./actions";

export function Refresh() {
  const router = useRouter();
  return <Button type="button" variant="outline" onClick={() => router.refresh()}>Refresh</Button>;
}

export function Operation({ intent, label, children, confirmText, disabled = false }: {
  intent: Intent; label: string; children?: ReactNode; confirmText?: string; disabled?: boolean;
}) {
  const [state, action, pending] = useActionState<Result, FormData>(mutate.bind(null, intent), {});
  return <form action={action} onSubmit={e => {
    if (confirmText && !window.confirm(confirmText)) e.preventDefault();
  }} className="flex flex-col gap-2">
    <fieldset disabled={pending || disabled} className="flex flex-wrap items-end gap-2">
      {children}
      <Button type="submit" disabled={pending || disabled}
        variant={intent.op === "cancel" ? "destructive" : intent.op === "recount" ? "outline" : "default"}>
        {pending ? "Saving…" : label}
      </Button>
    </fieldset>
    {state.error && <div role="alert" className="max-w-sm text-sm text-destructive">
      {state.error} {state.conflict && <Refresh />}
    </div>}
    {state.saved && <small role="status">Saved</small>}
  </form>;
}
