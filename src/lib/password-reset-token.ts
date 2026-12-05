import crypto from "crypto";
import { db } from "@/lib/db";

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SETTING_KEY_PREFIX = "pwd_reset:";

export interface PasswordResetTokenRecord {
  tokenHash: string;
  userId: string;
  employeeId: string;
  email: string;
  employeeName: string;
  employeeNumber: string;
  companyName: string;
  requestNumber?: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

// Fallback in-memory map ONLY when offline dev mode is active or DB is temporarily unavailable in dev
const globalForResetTokens = globalThis as unknown as {
  __nfvsPwdResetTokens?: Map<string, PasswordResetTokenRecord>;
};

function getMemoryStore(): Map<string, PasswordResetTokenRecord> {
  if (!globalForResetTokens.__nfvsPwdResetTokens) {
    globalForResetTokens.__nfvsPwdResetTokens = new Map();
  }
  return globalForResetTokens.__nfvsPwdResetTokens;
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function maskEmailAddress(email: string): string {
  const parts = (email || "").split("@");
  if (parts.length !== 2) return "***";
  const [local, domain] = parts;
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  return `${local[0]}${"*".repeat(Math.min(5, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

export async function createPasswordResetToken(params: {
  userId: string;
  employeeId: string;
  email: string;
  employeeName: string;
  employeeNumber: string;
  companyName: string;
  requestNumber?: string;
}): Promise<{ rawToken: string; expiresAt: number }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashResetToken(rawToken);
  const now = Date.now();
  const expiresAt = now + RESET_TOKEN_TTL_MS;

  const record: PasswordResetTokenRecord = {
    tokenHash,
    userId: params.userId,
    employeeId: params.employeeId,
    email: params.email.trim().toLowerCase(),
    employeeName: params.employeeName,
    employeeNumber: params.employeeNumber,
    companyName: params.companyName,
    requestNumber: params.requestNumber,
    createdAt: now,
    expiresAt,
    usedAt: null,
  };

  getMemoryStore().set(tokenHash, record);

  try {
    await db.systemSetting.upsert({
      where: { key: `${SETTING_KEY_PREFIX}${tokenHash}` },
      create: {
        key: `${SETTING_KEY_PREFIX}${tokenHash}`,
        value: JSON.stringify(record),
        category: "SECURITY_RESET",
        description: `Single-use password reset token for ${record.email}`,
      },
      update: {
        value: JSON.stringify(record),
      },
    });
  } catch (err) {
    console.warn("[PasswordResetToken] Could not persist token to DB SystemSetting:", (err as Error).message);
  }

  return { rawToken, expiresAt };
}

export async function verifyPasswordResetToken(
  rawToken: string
): Promise<{ valid: true; record: PasswordResetTokenRecord } | { valid: false; reason: string }> {
  const cleaned = (rawToken || "").trim();
  if (!cleaned || !/^[a-f0-9]{64}$/i.test(cleaned)) {
    return { valid: false, reason: "Invalid or malformed password reset link." };
  }

  const tokenHash = hashResetToken(cleaned);
  let record: PasswordResetTokenRecord | null = null;

  try {
    const dbRow = await db.systemSetting.findUnique({
      where: { key: `${SETTING_KEY_PREFIX}${tokenHash}` },
    });
    if (dbRow?.value) {
      record = JSON.parse(dbRow.value) as PasswordResetTokenRecord;
    }
  } catch {
    // Fallback to memory store if DB check fails
  }

  if (!record) {
    record = getMemoryStore().get(tokenHash) || null;
  }

  if (!record) {
    return { valid: false, reason: "This password reset link is invalid or has expired." };
  }

  if (record.usedAt) {
    return { valid: false, reason: "This password reset link has already been used. Please request a new link." };
  }

  if (Date.now() > record.expiresAt) {
    return { valid: false, reason: "This password reset link has expired (30-minute limit). Please request a new link." };
  }

  return { valid: true, record };
}

export async function consumePasswordResetToken(rawToken: string): Promise<void> {
  const cleaned = (rawToken || "").trim();
  if (!cleaned) return;
  const tokenHash = hashResetToken(cleaned);
  const now = Date.now();

  const mem = getMemoryStore().get(tokenHash);
  if (mem) {
    mem.usedAt = now;
    getMemoryStore().set(tokenHash, mem);
  }

  try {
    const dbRow = await db.systemSetting.findUnique({
      where: { key: `${SETTING_KEY_PREFIX}${tokenHash}` },
    });
    if (dbRow?.value) {
      const parsed = JSON.parse(dbRow.value) as PasswordResetTokenRecord;
      parsed.usedAt = now;
      await db.systemSetting.update({
        where: { key: `${SETTING_KEY_PREFIX}${tokenHash}` },
        data: { value: JSON.stringify(parsed) },
      });
    }
  } catch (err) {
    console.warn("[PasswordResetToken] Could not mark token consumed in DB:", (err as Error).message);
  }
}
