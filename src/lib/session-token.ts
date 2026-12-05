import { SystemRoleCode } from "@/types";
import { isSessionRevoked } from "./session-revocation";

export interface SessionPayload {
  sessionId: string;
  userId: string;
  email: string;
  roleCode: SystemRoleCode;
  activeCompanyId?: string;
  iat: number;
  expiresAt: number;
}

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const globalForSecret = globalThis as unknown as {
  __nfvsEphemeralDevSecret?: string;
};

// Pure JavaScript RFC 6234 SHA-256 implementation (Edge Runtime and Node.js compatible)
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256(data: Uint8Array<any> | string): Uint8Array<ArrayBuffer> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const bitLength = bytes.length * 8;
  const newByteLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buffer = new Uint8Array(newByteLen);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;

  const view = new DataView(buffer.buffer);
  view.setUint32(newByteLen - 4, bitLength >>> 0, false);
  view.setUint32(newByteLen - 8, Math.floor(bitLength / 0x100000000), false);

  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a,
    h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let i = 0; i < newByteLen; i += 64) {
    for (let j = 0; j < 16; j++) {
      w[j] = view.getUint32(i + j * 4, false);
    }
    for (let j = 16; j < 64; j++) {
      const s0 =
        ((w[j - 15] >>> 7) | (w[j - 15] << 25)) ^
        ((w[j - 15] >>> 18) | (w[j - 15] << 14)) ^
        (w[j - 15] >>> 3);
      const s1 =
        ((w[j - 2] >>> 17) | (w[j - 2] << 15)) ^
        ((w[j - 2] >>> 19) | (w[j - 2] << 13)) ^
        (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }

    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4,
      f = h5,
      g = h6,
      h = h7;

    for (let j = 0; j < 64; j++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/**
 * Pure JavaScript RFC 2104 HMAC-SHA256 (Edge Runtime and Node.js compatible)
 */
function hmacSha256(keyStr: string, dataStr: string): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  let keyBytes: Uint8Array<any> = enc.encode(keyStr);
  const dataBytes = enc.encode(dataStr);

  const blockSize = 64;
  if (keyBytes.length > blockSize) {
    keyBytes = sha256(keyBytes);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }

  const inner = new Uint8Array(blockSize + dataBytes.length);
  inner.set(iKeyPad, 0);
  inner.set(dataBytes, blockSize);
  const innerHash = sha256(inner);

  const outer = new Uint8Array(blockSize + 32);
  outer.set(oKeyPad, 0);
  outer.set(innerHash, blockSize);
  return sha256(outer);
}

/**
 * Constant-time byte comparison to prevent timing attacks.
 */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a[i] ^ b[i];
  }
  return mismatch === 0;
}

export function base64UrlEncode(str: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64url");
  }
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(str: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "base64url").toString("utf8");
  }
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64url");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function generateRandomHex(byteCount = 24): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("[SECURITY CRITICAL] Cryptographically secure RNG (crypto.getRandomValues) is unavailable.");
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Resolves the cryptographic secret used for HMAC-SHA256 signing.
 * In production, a secure environment variable (>= 32 characters) is strictly required.
 */
export function getSessionSecret(): string {
  const secret = (process.env.SESSION_SECRET || process.env.AUTH_SECRET || process.env.JWT_SECRET || "").trim();
  if (secret.length >= 32) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "[SECURITY CRITICAL] SESSION_SECRET environment variable must be set and at least 32 characters in production."
    );
  }
  if (!globalForSecret.__nfvsEphemeralDevSecret) {
    globalForSecret.__nfvsEphemeralDevSecret = generateRandomHex(32);
  }
  return globalForSecret.__nfvsEphemeralDevSecret;
}

/**
 * Creates a cryptographically signed session token using HMAC-SHA256.
 * Format: `<base64url(payload)>.<base64url(hmac)>`
 */
export function createSignedSessionToken(
  user: {
    id: string;
    email: string;
    roleCode: SystemRoleCode;
    activeCompanyId?: string;
  },
  options?: {
    customSessionId?: string;
    expiresInMs?: number;
    secret?: string;
  }
): string {
  const now = Date.now();
  const sessionId = options?.customSessionId || generateRandomHex(24);
  const ttl = options?.expiresInMs !== undefined ? options.expiresInMs : TOKEN_TTL_MS;

  const payload: SessionPayload = {
    sessionId,
    userId: user.id,
    email: user.email,
    roleCode: user.roleCode,
    activeCompanyId: user.activeCompanyId,
    iat: now,
    expiresAt: now + ttl,
  };

  const payloadEncoded = base64UrlEncode(JSON.stringify(payload));
  const secret = options?.secret || getSessionSecret();
  const signatureBytes = hmacSha256(secret, payloadEncoded);
  const signature = bytesToBase64Url(signatureBytes);

  return `${payloadEncoded}.${signature}`;
}

/**
 * Verifies a cryptographically signed session token.
 * Validates HMAC-SHA256 signature, expiry, and revocation state.
 * Never trusts unsigned, tampered, expired or revoked tokens.
 */
export function verifySessionToken(
  token: string | null | undefined,
  options?: { secret?: string }
): SessionPayload | null {
  if (!token || typeof token !== "string") {
    return null;
  }

  const parts = token.split(".");
  // Reject tokens that do not follow strictly the signed format: payload.signature
  if (parts.length !== 2) {
    return null;
  }

  const [payloadEncoded, signature] = parts;
  if (!payloadEncoded || !signature) {
    return null;
  }

  try {
    const secret = options?.secret || getSessionSecret();
    const expectedSigBytes = hmacSha256(secret, payloadEncoded);
    const expectedSig = bytesToBase64Url(expectedSigBytes);

    const sigBytes = new TextEncoder().encode(signature);
    const expSigBytes = new TextEncoder().encode(expectedSig);

    if (!timingSafeEqualBytes(sigBytes, expSigBytes)) {
      return null;
    }

    const payloadRaw = base64UrlDecode(payloadEncoded);
    const payload: SessionPayload = JSON.parse(payloadRaw);

    // Validate required claims
    if (!payload.sessionId || !payload.userId || !payload.email || !payload.roleCode) {
      return null;
    }

    // Check expiration timestamp
    if (!payload.expiresAt || typeof payload.expiresAt !== "number" || Date.now() > payload.expiresAt) {
      return null;
    }

    // Check if session or user has been revoked
    if (isSessionRevoked(payload.sessionId, payload.userId, payload.iat)) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
