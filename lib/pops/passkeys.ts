import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { getPopsDb } from "@/lib/pops/db";
import { hashToken } from "@/lib/pops/auth";

// Do not derive the trust boundary from request headers or preview hostnames.
export const PASSKEY_ORIGIN = "https://petercurry.org";
export const PASSKEY_RP_ID = "petercurry.org";
export const PASSKEY_TTL_SECONDS = 300;
export const PASSKEY_COOKIE = "pops_passkey_challenge";
const ownerID = Buffer.from("pops-owner-v1");
type Kind = "register" | "authenticate";

export async function issueChallenge(challenge: string, kind: Kind, sessionId: string | null) {
  const db = getPopsDb();
  await db.popsPasskeyChallenge.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  await db.popsPasskeyChallenge.create({
    data: { id: hashToken(challenge), kind, sessionId, expiresAt: new Date(Date.now() + PASSKEY_TTL_SECONDS * 1000) },
  });
}

export async function consumeChallenge(challenge: string | undefined, kind: Kind, sessionId: string | null) {
  if (!challenge || challenge.length > 200) return false;
  // Atomic single-use consumption even with two simultaneous requests.
  const result = await getPopsDb().popsPasskeyChallenge.deleteMany({
    where: { id: hashToken(challenge), kind, sessionId, expiresAt: { gt: new Date() } },
  });
  return result.count === 1;
}

export async function registrationOptions() {
  const existing = await getPopsDb().popsPasskey.findMany({ select: { id: true } });
  return generateRegistrationOptions({
    rpName: "POps", rpID: PASSKEY_RP_ID, userName: "POps owner",
    userID: ownerID, attestationType: "none", timeout: 120_000,
    excludeCredentials: existing.map(({ id }) => ({ id })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
}

export async function authenticationOptions() {
  // Discoverable credentials avoid revealing registered credential identifiers.
  return generateAuthenticationOptions({
    rpID: PASSKEY_RP_ID, userVerification: "required", timeout: 120_000,
  });
}

export async function registerPasskey(response: RegistrationResponseJSON, challenge: string) {
  const result = await verifyRegistrationResponse({
    response, expectedChallenge: challenge, expectedOrigin: PASSKEY_ORIGIN,
    expectedRPID: PASSKEY_RP_ID, requireUserVerification: true,
  });
  if (!result.verified) return false;
  const { credential } = result.registrationInfo;
  await getPopsDb().popsPasskey.create({
    data: { id: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: BigInt(credential.counter) },
  });
  return true;
}

export async function authenticatePasskey(response: AuthenticationResponseJSON, challenge: string) {
  const db = getPopsDb();
  const stored = await db.popsPasskey.findUnique({ where: { id: response.id } });
  if (!stored) return false;
  if (response.response.userHandle && response.response.userHandle !== ownerID.toString("base64url")) return false;
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: PASSKEY_ORIGIN,
    expectedRPID: PASSKEY_RP_ID, requireUserVerification: true,
    credential: { id: stored.id, publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")), counter: Number(stored.counter) },
  });
  if (!result.verified) return false;
  const updated = await db.popsPasskey.updateMany({
    where: { id: stored.id, counter: stored.counter },
    data: { counter: BigInt(result.authenticationInfo.newCounter), lastUsedAt: new Date() },
  });
  return updated.count === 1;
}
