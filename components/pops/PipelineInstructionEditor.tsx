"use client";

import { useMemo, useState } from "react";

import { changedLines } from "@/lib/pops/instruction-diff";

export function PipelineInstructionEditor({ current }: { current: string }) {
  const [value, setValue] = useState(current);
  const diff = useMemo(() => changedLines(current, value), [current, value]);
  const added = diff.filter((line) => line.kind === "added").length;
  const removed = diff.length - added;

  return (
    <>
      <details className="pops-more">
        <summary>Manual instruction editing</summary>
        <textarea id="p-instr" name="instructions" value={value} onChange={(e) => setValue(e.target.value)} required maxLength={32000} className="pops-code" aria-label="Pipeline instructions" />
      </details>
      {diff.length > 0 ? (
        <details className="pops-more">
          <summary>Exact change: {added} added, {removed} removed {added + removed === 1 ? "line" : "lines"}</summary>
          <div className="pops-pre" aria-label="Instruction changes">
            {diff.map((line, i) => (
              <div key={i} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: line.kind === "added" ? "var(--text)" : "var(--muted)" }}>
                {line.kind === "added" ? "+ " : "− "}{line.text}
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </>
  );
}
