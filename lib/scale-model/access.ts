import { createHash, timingSafeEqual } from "node:crypto";

import type { PrivateReference } from "./model";

export const scaleModelChallenge = 'Basic realm="Lucid Dot scale model", charset="UTF-8"';
export const scaleModelPrivateHeaders = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export function scaleModelAccess(authorization?: string | null) {
  let config: { credentialDigest?: string; reference?: PrivateReference } | null;
  try {
    config = JSON.parse(process.env.SCALE_MODEL_PRIVATE_CONFIG ?? "null");
  } catch {
    return { status: 404 } as const;
  }
  if (!config?.reference || typeof config.credentialDigest !== "string" || !/^[a-f0-9]{64}$/.test(config.credentialDigest)) {
    return { status: 404 } as const;
  }

  const credentials = /^Basic ([A-Za-z0-9+/]{1,128}={0,2})$/i.exec(authorization ?? "")?.[1];
  const digest = credentials && createHash("sha256").update(Buffer.from(credentials, "base64")).digest();
  if (!digest || !timingSafeEqual(digest, Buffer.from(config.credentialDigest, "hex"))) return { status: 401 } as const;
  return { status: 200, reference: config.reference } as const;
}
