const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function obsidianEnabled(env: Record<string, string | undefined> = process.env) {
  if (env.POPS_OBSIDIAN_LOCAL !== "1" || env.VERCEL) return false;
  try {
    const site = new URL(env.POPS_BASE_URL ?? "");
    const db = new URL(env.DATABASE_URL ?? "");
    return ["http:", "https:"].includes(site.protocol) && loopback.has(site.hostname)
      && ["postgres:", "postgresql:"].includes(db.protocol) && loopback.has(db.hostname)
      && [...db.searchParams.keys()].every((name) => name === "schema" || name === "sslmode");
  } catch {
    return false;
  }
}
