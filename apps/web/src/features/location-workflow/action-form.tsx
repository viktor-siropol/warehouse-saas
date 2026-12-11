"use client";

import { useActionState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ActionState } from "./types";

export function ActionForm({ action, children, submit }: {
  action: (previous: ActionState, form: FormData) => Promise<ActionState>;
  children?: ReactNode;
  submit: string;
}) {
  const [state, formAction, pending] = useActionState(action, { error: null, success: null });
  return (
    <form action={formAction} className="space-y-3">
      <fieldset disabled={pending} className="space-y-3">
        {children}
        <Button type="submit" disabled={pending}>{pending ? "Working..." : submit}</Button>
      </fieldset>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-success">{state.success}</p>}
    </form>
  );
}
