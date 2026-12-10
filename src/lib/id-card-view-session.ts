import crypto from "crypto";
import { getSessionSecret } from "./session-token";
import { generateRandomHex } from "./edge-session";
import type { DbTarget } from "./db";

export const ID_CARD_VIEW_TTL_SECONDS = 30;
export const ID_CARD_VIEW_TTL_MS = ID_CARD_VIEW_TTL_SECONDS * 1000;

interface IdCardViewGrantPayload {
  t: string;
  db: DbTarget;
  iat: number;
  exp: number;
  n: string;
}

export type IdCardViewGrantVerification =
  | {
      valid: true;
      token: string;
      dbTarget: DbTarget;
      issuedAt: number;
      expiresAt: number;
      remainingSeconds: number;
    }
  | {
      valid: false;
      reason: "missing" | "invalid" | "expired";
    };

function signPayload(payloadB64: string): string {
  const secret = getSessionSecret();
  return crypto
    .createHmac("sha256", `${secret}:id-card-view`)
    .update(payloadB64)
    .digest("base64url");
}

/**
 * Issues a short-lived (30-second) HMAC-signed viewing grant when a physical
 * ID card barcode (`/i/<token>` or `/id/<token>`) is scanned.
 * The printed barcode URL itself never changes; each scan opens a fresh 30s session.
 */
export function createIdCardViewGrant(
  shareToken: string,
  dbTarget: DbTarget,
  ttlSeconds: number = ID_CARD_VIEW_TTL_SECONDS
): { grant: string; issuedAt: number; expiresAt: number } {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + ttlSeconds * 1000;
  const payload: IdCardViewGrantPayload = {
    t: shareToken,
    db: dbTarget,
    iat: issuedAt,
    exp: expiresAt,
    n: generateRandomHex(8),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64);
  return {
    grant: `${payloadB64}.${sig}`,
    issuedAt,
    expiresAt,
  };
}

/**
 * Verifies a 30-second ID card viewing grant against its shareToken, HMAC signature,
 * and expiration timestamp.
 */
export function verifyIdCardViewGrant(
  shareToken: string,
  rawGrant: string | null | undefined
): IdCardViewGrantVerification {
  if (!rawGrant || typeof rawGrant !== "string") {
    return { valid: false, reason: "missing" };
  }

  const parts = rawGrant.trim().split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "invalid" };
  }

  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) {
    return { valid: false, reason: "invalid" };
  }

  let expectedSig: string;
  try {
    expectedSig = signPayload(payloadB64);
  } catch {
    return { valid: false, reason: "invalid" };
  }

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "invalid" };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as Partial<IdCardViewGrantPayload>;

    if (
      !parsed ||
      typeof parsed.t !== "string" ||
      parsed.t !== shareToken ||
      typeof parsed.exp !== "number" ||
      typeof parsed.iat !== "number"
    ) {
      return { valid: false, reason: "invalid" };
    }

    const now = Date.now();
    if (now > parsed.exp) {
      return { valid: false, reason: "expired" };
    }

    const remainingSeconds = Math.max(1, Math.ceil((parsed.exp - now) / 1000));
    return {
      valid: true,
      token: parsed.t,
      dbTarget: parsed.db === "naree" ? "naree" : "nfvs",
      issuedAt: parsed.iat,
      expiresAt: parsed.exp,
      remainingSeconds,
    };
  } catch {
    return { valid: false, reason: "invalid" };
  }
}
