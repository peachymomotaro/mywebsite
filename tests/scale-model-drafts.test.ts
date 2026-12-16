import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "../app/internal/scale-model/drafts/[slug]/route";
import { scaleModelDraftLinks } from "../lib/scale-model/drafts";

const credential = Buffer.from("founder:fixture-password").toString("base64");
const slug = "fixture-draft";
const html = "<!doctype html><title>Fixture bulletin</title><p>Private draft text.</p>";

function openDraft(authorization?: string, selected = slug) {
  const headers = new Headers();
  if (authorization) headers.set("Authorization", authorization);
  const request = new Request("https://example.org/internal/scale-model/drafts/" + encodeURIComponent(selected), { headers });
  return GET(request, { params: Promise.resolve({ slug: selected }) });
}

beforeEach(() => {
  vi.stubEnv("SCALE_MODEL_PRIVATE_CONFIG", JSON.stringify({
    credentialDigest: createHash("sha256").update(Buffer.from(credential, "base64")).digest("hex"),
    reference: { fixture: true },
  }));
  vi.stubEnv("SCALE_MODEL_DRAFTS_JSON", JSON.stringify({
    [slug]: { title: "Fixture bulletin", htmlGzip: gzipSync(html).toString("base64") },
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe("private scale model drafts", () => {
  it.each([undefined, "Basic " + Buffer.from("founder:wrong").toString("base64")])(
    "challenges credentials %s with the calculator realm and omits the draft", async authorization => {
      const response = await openDraft(authorization);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Basic realm="Lucid Dot scale model", charset="UTF-8"');
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).not.toContain("Private draft text");
    },
  );

  it("serves the original HTML only after the calculator password check", async () => {
    const response = await openDraft("Basic " + credential);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Authorization");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(await response.text()).toBe(html);
  });

  it("returns the exact link metadata without the preview body for calculator props", () => {
    expect(scaleModelDraftLinks()).toEqual([{ slug, title: "Fixture bulletin" }]);
  });

  it("keeps the password protection when the draft catalogue is unavailable", async () => {
    vi.stubEnv("SCALE_MODEL_DRAFTS_JSON", "");
    expect((await openDraft()).status).toBe(401);
    expect((await openDraft("Basic " + credential)).status).toBe(404);
  });

  it("rejects unknown drafts and fails closed without the calculator password configuration", async () => {
    expect((await openDraft("Basic " + credential, "no-such-draft")).status).toBe(404);
    vi.stubEnv("SCALE_MODEL_PRIVATE_CONFIG", "");
    expect((await openDraft("Basic " + credential)).status).toBe(404);
  });
});
