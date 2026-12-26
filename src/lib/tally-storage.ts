import crypto from "crypto";
import fs from "fs";
import path from "path";
import { sanitizeSegment } from "@/lib/file-security";

export const TALLY_INVOICE_STORAGE_ROOT = path.resolve(process.cwd(), "storage", "tally-invoices");
export const TALLY_BACKUP_STORAGE_ROOT = path.resolve(process.cwd(), "storage", "tally-backups");

export const MAX_INVOICE_BYTES = 20 * 1024 * 1024; // 20MB
export const MAX_BACKUP_BYTES = 250 * 1024 * 1024; // 250MB

const INVOICE_ALLOWED_EXT_MIME: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".xlsx": [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/zip",
    "application/octet-stream",
  ],
  ".csv": ["text/csv", "application/csv", "text/plain", "application/vnd.ms-excel"],
};

const BACKUP_ALLOWED_EXT = new Set([
  ".tbk",
  ".tsf",
  ".zip",
  ".xml",
  ".500",
  ".900",
  ".1800",
  ".bak",
  ".tar",
  ".gz",
  ".json",
  ".cfg",
  ".sav",
]);

// Matches TallyPrime / Tally.ERP 9 multi-volume backup extensions (.001-.999)
// and numeric company data format versions (.500, .900, .1800, .2000, etc.)
const TALLY_NUMERIC_BACKUP_EXT = /^\.(?:00[1-9]|0[1-9]\d|[1-9]\d{2,3})$/;

export function isAllowedBackupExtension(ext: string): boolean {
  const normalized = (ext || "").toLowerCase();
  return BACKUP_ALLOWED_EXT.has(normalized) || TALLY_NUMERIC_BACKUP_EXT.test(normalized);
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function verifyInvoiceMagicBytes(ext: string, buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;
  switch (ext) {
    case ".pdf":
      return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case ".png":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case ".jpg":
    case ".jpeg":
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case ".xlsx":
      return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
    case ".csv":
      // CSV must be valid UTF-8 text without null bytes
      return !buffer.subarray(0, Math.min(buffer.length, 2048)).includes(0x00);
    default:
      return false;
  }
}

export function validateInvoiceFile(
  originalName: string,
  mimeType: string,
  buffer: Buffer
): { ok: true; ext: string; safeMime: string } | { ok: false; error: string } {
  const ext = path.extname(originalName || "").toLowerCase();
  if (!ext || !INVOICE_ALLOWED_EXT_MIME[ext]) {
    return {
      ok: false,
      error: `Unsupported invoice file type "${ext || "none"}". Allowed: PDF, JPG, PNG, XLSX, CSV.`,
    };
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: "Uploaded invoice file is empty." };
  }
  if (buffer.length > MAX_INVOICE_BYTES) {
    return { ok: false, error: "Invoice file exceeds 20MB maximum size." };
  }
  if (!verifyInvoiceMagicBytes(ext, buffer)) {
    return { ok: false, error: `File signature does not match declared extension "${ext}".` };
  }
  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();
  const allowedMimes = INVOICE_ALLOWED_EXT_MIME[ext];
  const safeMime = normalizedMime && allowedMimes.includes(normalizedMime) ? normalizedMime : allowedMimes[0];
  return { ok: true, ext, safeMime };
}

export function validateBackupFile(
  originalName: string,
  buffer: Buffer
): { ok: true; ext: string } | { ok: false; error: string } {
  const ext = path.extname(originalName || "").toLowerCase();
  if (!ext || !isAllowedBackupExtension(ext)) {
    return {
      ok: false,
      error: `Unsupported backup file extension "${ext || "none"}". Allowed: Tally data/backup files (.tbk, .1800, .900, .500, .tsf, .001-.999) and archives (.zip, .xml, .bak, .tar, .gz, .json).`,
    };
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: "Backup file is empty." };
  }
  if (buffer.length > MAX_BACKUP_BYTES) {
    return { ok: false, error: "Backup file exceeds 250MB limit." };
  }
  return { ok: true, ext };
}

export function saveCompanyFile(
  root: string,
  organizationId: string,
  originalName: string,
  buffer: Buffer
): { storagePath: string; absolutePath: string; sha256Hash: string; storedFileName: string } {
  const safeOrg = sanitizeSegment(organizationId);
  const ext = path.extname(originalName || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  const baseName = path
    .basename(originalName || "file", path.extname(originalName || ""))
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 60);

  const unique = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  const storedFileName = `${baseName}_${unique}${ext}`;
  const dir = path.resolve(root, safeOrg);

  // Enforce containment inside storage root
  if (!dir.startsWith(root + path.sep)) {
    throw new Error("Invalid organization storage path");
  }
  fs.mkdirSync(dir, { recursive: true });

  const absolutePath = path.resolve(dir, storedFileName);
  if (!absolutePath.startsWith(dir + path.sep)) {
    throw new Error("Path traversal detected while saving file");
  }

  fs.writeFileSync(absolutePath, buffer);
  const sha256Hash = computeSha256Hex(buffer);
  const folderName = path.basename(root);
  const storagePath = `storage/${folderName}/${safeOrg}/${storedFileName}`;

  return { storagePath, absolutePath, sha256Hash, storedFileName };
}

/**
 * Strictly resolves a stored Tally file inside the authorized organization directory.
 */
export function resolveSafeCompanyFilePath(
  root: string,
  organizationId: string,
  storagePath: string
): string | null {
  if (!storagePath || storagePath.includes("\0")) return null;
  const folderName = path.basename(root);
  const prefix = `storage/${folderName}/`;
  const normalized = storagePath.replace(/\\/g, "/").trim();
  if (!normalized.startsWith(prefix) || normalized.includes("..")) return null;

  const rel = normalized.slice(prefix.length);
  const safeOrg = sanitizeSegment(organizationId);
  const orgDir = path.resolve(root, safeOrg);
  const candidate = path.resolve(root, rel);

  if (!candidate.startsWith(root + path.sep) || !candidate.startsWith(orgDir + path.sep)) {
    return null;
  }
  return candidate;
}

/**
 * Re-computes SHA-256 on disk to guarantee backup integrity.
 */
export function verifyFileChecksumOnDisk(
  root: string,
  organizationId: string,
  storagePath: string,
  expectedSha256: string
): { exists: boolean; verified: boolean; actualChecksum: string | null; fileSize: number } {
  const absPath = resolveSafeCompanyFilePath(root, organizationId, storagePath);
  if (!absPath || !fs.existsSync(absPath)) {
    return { exists: false, verified: false, actualChecksum: null, fileSize: 0 };
  }
  const buf = fs.readFileSync(absPath);
  const actual = computeSha256Hex(buf);
  return {
    exists: true,
    verified: actual.toLowerCase() === (expectedSha256 || "").toLowerCase(),
    actualChecksum: actual,
    fileSize: buf.length,
  };
}
