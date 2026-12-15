import { NextRequest, NextResponse } from "next/server";
import { checkOwnerPassword, createPopsSession, getPopsCookieOptions, POPS_SESSION_COOKIE, validatePopsSession } from "@/lib/pops/auth";
import { getPopsDb } from "@/lib/pops/db";
import { safeNextPath } from "@/lib/pops/paths";
import { consumeRateLimit } from "@/lib/reading-river/rate-limit";
import {
  authenticationOptions, authenticatePasskey, consumeChallenge, issueChallenge,
  PASSKEY_COOKIE, PASSKEY_ORIGIN, PASSKEY_TTL_SECONDS, registrationOptions, registerPasskey,
} from "@/lib/pops/passkeys";

const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/api/pops/passkeys" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const reply = (data: object) => NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== PASSKEY_ORIGIN) return fail("Invalid origin.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("Invalid request.", 415);
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const limit = await consumeRateLimit({ name: "pops_passkey_ip_15m", key: ip, limit: 30, windowMs: 900_000 }, getPopsDb);
    if (!limit.allowed) return fail("Too many attempts. Try again later.", 429);
    const body = await request.json();
    if (!body || typeof body !== "object") return fail("Invalid request.");
    const { action } = body;
    if (!["register-options", "register-verify", "authenticate-options", "authenticate-verify"].includes(action)) return fail("Invalid request.");
    const registering = action.startsWith("register");
    const kind = registering ? "register" : "authenticate";
    const session = registering ? await validatePopsSession(request.cookies.get(POPS_SESSION_COOKIE)?.value) : null;
    if (registering && !session) return fail("Sign in first.", 401);

    if (action.endsWith("-options")) {
      // Existing session alone cannot create a lasting credential.
      if (registering) {
        const passwordLimit = await consumeRateLimit({ name: "pops_login_ip_15m", key: ip, limit: 10, windowMs: 900_000 }, getPopsDb);
        if (!passwordLimit.allowed) return fail("Too many attempts. Try again later.", 429);
        if (typeof body.password !== "string" || !await checkOwnerPassword(body.password)) return fail("Current password required.", 403);
      }
      const options = registering ? await registrationOptions() : await authenticationOptions();
      await issueChallenge(options.challenge, kind, session?.id ?? null);
      const res = reply({ options });
      res.cookies.set(PASSKEY_COOKIE, options.challenge, { ...cookieOptions, maxAge: PASSKEY_TTL_SECONDS });
      return res;
    }

    const challenge = request.cookies.get(PASSKEY_COOKIE)?.value;
    if (!challenge || !await consumeChallenge(challenge, kind, session?.id ?? null)) return fail("Challenge expired. Start again.");
    const verified = registering
      ? await registerPasskey(body.response, challenge)
      : await authenticatePasskey(body.response, challenge);
    if (!verified) return fail("Passkey verification failed.", 401);

    const res = reply({ ok: true, next: safeNextPath(body.next) });
    res.cookies.set(PASSKEY_COOKIE, "", { ...cookieOptions, maxAge: 0 });
    if (!registering) {
      const token = await createPopsSession();
      res.cookies.set(POPS_SESSION_COOKIE, token, getPopsCookieOptions());
    }
    return res;
  } catch {
    return fail("Unable to complete passkey request. Try again.");
  }
}
