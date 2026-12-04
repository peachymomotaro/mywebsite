export function obsidianEnabled(env: Record<string, string | undefined> = process.env) {
  if (env.POPS_OBSIDIAN_ENABLED !== "1") return false;
  try {
    const db = new URL(env.POPS_DATABASE_URL ?? "");
    return ["postgres:", "postgresql:"].includes(db.protocol) && !!db.hostname;
  } catch {
    return false;
  }
}
