import { timingSafeEqual } from "node:crypto";
import { runAutomaticWork } from "@/lib/pops/automatic-work";
import { json } from "@/lib/pops/http";

export const maxDuration = 30;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "automatic_execution_unconfigured" }, 503);
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return json({ error: "unauthorized" }, 401);
  return json(await runAutomaticWork());
}
