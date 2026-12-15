// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/pops/passkeys/route";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), password: vi.fn(), challenge: vi.fn(), issue: vi.fn(),
  register: vi.fn(), authenticate: vi.fn(), createSession: vi.fn(), rate: vi.fn(),
}));
vi.mock("@/lib/pops/db", () => ({ getPopsDb: vi.fn() }));
vi.mock("@/lib/reading-river/rate-limit", () => ({ consumeRateLimit: mocks.rate }));
vi.mock("@/lib/pops/auth", () => ({
  validatePopsSession: mocks.session, checkOwnerPassword: mocks.password,
  createPopsSession: mocks.createSession, getPopsCookieOptions: () => ({ httpOnly: true, secure: true }),
  POPS_SESSION_COOKIE: "pops_session",
}));
vi.mock("@/lib/pops/passkeys", () => ({
  PASSKEY_ORIGIN: "https://petercurry.org", PASSKEY_COOKIE: "pops_passkey_challenge", PASSKEY_TTL_SECONDS: 300,
  authenticationOptions: async () => ({ challenge: "login-challenge" }),
  registrationOptions: async () => ({ challenge: "registration-challenge" }),
  consumeChallenge: mocks.challenge, issueChallenge: mocks.issue,
  registerPasskey: mocks.register, authenticatePasskey: mocks.authenticate,
}));
function request(body: object, origin = "https://petercurry.org") {
  return new NextRequest("https://petercurry.org/api/pops/passkeys", {
    method: "POST", headers: { origin, "content-type": "application/json", cookie: "pops_session=existing;pops_passkey_challenge=challenge" },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rate.mockResolvedValue({ allowed: true });
  mocks.session.mockResolvedValue({ id: "session" });
  mocks.password.mockResolvedValue(true);
  mocks.challenge.mockResolvedValue(true);
  mocks.register.mockResolvedValue(true);
  mocks.authenticate.mockResolvedValue(true);
  mocks.createSession.mockResolvedValue("new-token");
});

describe("POps passkey route", () => {
  it("rejects other origins before database work", async () => {
    expect((await POST(request({ action: "authenticate-options" }, "https://evil.example"))).status).toBe(403);
    expect(mocks.rate).not.toHaveBeenCalled();
  });
  it("requires an owner session and current password for enrolment", async () => {
    mocks.session.mockResolvedValueOnce(null);
    expect((await POST(request({ action: "register-options", password: "pw" }))).status).toBe(401);
    mocks.password.mockResolvedValueOnce(false);
    expect((await POST(request({ action: "register-options", password: "wrong" }))).status).toBe(403);
    expect(mocks.issue).not.toHaveBeenCalled();
  });
  it("binds enrolment challenges to the current owner session", async () => {
    const result = await POST(request({ action: "register-options", password: "pw" }));
    expect(result.status).toBe(200);
    expect(mocks.issue).toHaveBeenCalledWith("registration-challenge", "register", "session");
    expect(result.headers.get("set-cookie")).toContain("HttpOnly");
  });
  it("does not verify a reused or expired challenge", async () => {
    mocks.challenge.mockResolvedValue(false);
    expect((await POST(request({ action: "authenticate-verify", response: {} }))).status).toBe(400);
    expect(mocks.authenticate).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it("does not create a session for an invalid signature", async () => {
    mocks.authenticate.mockResolvedValue(false);
    expect((await POST(request({ action: "authenticate-verify", response: {} }))).status).toBe(401);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it("issues the existing POps session after verification and sanitises the redirect", async () => {
    const result = await POST(request({ action: "authenticate-verify", response: {}, next: "https://evil.example" }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, next: "/pops" });
    expect(result.headers.get("set-cookie")).toContain("pops_session=new-token");
  });
});
