"use client";

import { useActionState, type ReactNode } from "react";
import type { WorkFormState } from "@/app/pops/work-actions";
import { CopyButton } from "@/components/pops/CopyButton";

export function WorkForm({
  action, children, label, secondary, value, disabled,
}: {
  action: (state: WorkFormState, form: FormData) => Promise<WorkFormState>;
  children?: ReactNode;
  label: string;
  secondary?: boolean;
  value?: { name: string; value: string };
  disabled?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className="pops-work-form">
      {children}
      {value && <input type="hidden" name={value.name} value={value.value} />}
      <button className={secondary ? "pops-secondary" : undefined} disabled={pending || disabled} type="submit">{label}</button>
      {state.error && <p role="alert" className="pops-error">{state.error}</p>}
      {state.prompt && <div className="pops-work-prompt">
        <p role="status">Task prompt ready. Give it to an agent with POps task-management access so it can save the outcome here.</p>
        <CopyButton text={state.prompt} label="Copy task prompt" />
        <details className="pops-more"><summary>Read the prompt</summary><pre>{state.prompt}</pre></details>
      </div>}
    </form>
  );
}
