type InstructionLine = { kind: "added" | "removed" | "unchanged"; text: string };
type DiffLine = InstructionLine & { kind: "added" | "removed" };

/** Compare line content while treating the browser's CRLF form encoding as equivalent. */
function compareLines(before: string, after: string): InstructionLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let first = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  let left = a.length;
  let right = b.length;
  while (left > first && right > first && a[left - 1] === b[right - 1]) { left--; right--; }
  const unchanged = (text: string): InstructionLine => ({ kind: "unchanged", text });
  return [
    ...a.slice(0, first).map(unchanged),
    ...compareMiddle(a.slice(first, left), b.slice(first, right)),
    ...a.slice(left).map(unchanged),
  ];
}

function compareMiddle(a: string[], b: string[]): InstructionLine[] {
  if (a.length * b.length > 300_000) {
    return [
      ...a.map((text): InstructionLine => ({ kind: "removed", text })),
      ...b.map((text): InstructionLine => ({ kind: "added", text })),
    ];
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const changes: InstructionLine[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      changes.push({ kind: "unchanged", text: a[i++] });
      j++;
    }
    else if (i < a.length && (j === b.length || dp[i + 1][j] >= dp[i][j + 1])) changes.push({ kind: "removed", text: a[i++] });
    else changes.push({ kind: "added", text: b[j++] });
  }
  return changes;
}

export function changedLines(before: string, after: string): DiffLine[] {
  return compareLines(before, after).filter((line): line is DiffLine => line.kind !== "unchanged");
}

export function instructionHunks(before: string, after: string) {
  const lines = compareLines(before, after);
  const ranges: { start: number; end: number }[] = [];
  lines.forEach((line, i) => {
    if (line.kind === "unchanged") return;
    const start = Math.max(0, i - 2);
    const end = Math.min(lines.length, i + 3);
    const previous = ranges.at(-1);
    if (previous && previous.end >= start) previous.end = end;
    else ranges.push({ start, end });
  });
  return ranges.map(({ start, end }) => {
    const excerpt = lines.slice(start, end);
    return {
      before: excerpt.filter(({ kind }) => kind !== "added"),
      after: excerpt.filter(({ kind }) => kind !== "removed"),
    };
  });
}
