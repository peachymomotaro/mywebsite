// @vitest-environment node
import { describe, expect, it } from "vitest";
import { checkOwnerPassword, getPasswordConfig, hashToken } from "@/lib/pops/auth";
import { readBearerToken } from "@/lib/pops/agent-auth";
import { safeNextPath } from "@/lib/pops/paths";
import { hashPassword } from "@/lib/reading-river/auth";

describe("POps owner password", () => {
  it("reads only the configured hash", () => {
    expect(getPasswordConfig({ POPS_PASSWORD_HASH: "h", POPS_PASSWORD: "p", QB_PASSWORD: "q" })).toEqual({ kind: "hash", value: "h" });
    expect(getPasswordConfig({ POPS_PASSWORD: "p", QB_PASSWORD: "q" })).toEqual({ kind: "missing" });
    expect(getPasswordConfig({ QB_PASSWORD: "q" })).toEqual({ kind: "missing" });
    expect(getPasswordConfig({})).toEqual({ kind: "missing" });
  });

  it("accepts the correct password for a valid hash", async () => {
    const hash = await hashPassword("correct horse");
    expect(await checkOwnerPassword("correct horse", { kind: "hash", value: hash })).toBe(true);
    expect(await checkOwnerPassword("wrong", { kind: "hash", value: hash })).toBe(false);
    expect(await checkOwnerPassword("", { kind: "hash", value: hash })).toBe(false);
  });

  it("fails closed for missing or malformed hashes", async () => {
    expect(await checkOwnerPassword("anything", { kind: "missing" })).toBe(false);
    expect(await checkOwnerPassword("anything", { kind: "hash", value: "scrypt$zz$zz" })).toBe(false);
    expect(await checkOwnerPassword("anything", { kind: "hash", value: "legacy password" })).toBe(false);
  });

  it("never stores raw session tokens", () => {
    expect(hashToken("abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("abc")).not.toContain("abc");
  });
});

describe("redirect and header parsing", () => {
  it("only redirects back inside POps after login", () => {
    const authorize = "/pops/oauth/authorize?client_id=test&state=hello%2Bthere&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback";
    expect(safeNextPath(authorize)).toBe(authorize);
    expect(safeNextPath("/pops/oauth/authorize?x=y#fragment")).toBe("/pops");
    expect(safeNextPath("/pops/tasks/abc")).toBe("/pops/tasks/abc");
    expect(safeNextPath("https://evil.example")).toBe("/pops");
    expect(safeNextPath("//evil.example")).toBe("/pops");
    expect(safeNextPath("/popsicle")).toBe("/pops");
    expect(safeNextPath("/pops/../reading-river")).toBe("/pops");
    expect(safeNextPath(undefined)).toBe("/pops");
  });

  it("reads bearer tokens strictly", () => {
    expect(readBearerToken("Bearer pops_abc")).toBe("pops_abc");
    expect(readBearerToken("bearer pops_abc")).toBe("pops_abc");
    expect(readBearerToken("Basic xyz")).toBeNull();
    expect(readBearerToken("Bearer a b")).toBeNull();
    expect(readBearerToken(null)).toBeNull();
  });
});

it("explicitly disables every password fallback", async () => {
  const config = getPasswordConfig({ POPS_PASSWORD_DISABLED: "true", POPS_PASSWORD: "p", QB_PASSWORD: "q", POPS_PASSWORD_HASH: "h" });
  expect(config).toEqual({ kind: "missing" });
  expect(await checkOwnerPassword("p", config)).toBe(false);
});
