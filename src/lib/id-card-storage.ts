import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { sanitizeSegment } from "@/lib/file-security";

export const MAX_ID_CARD_BYTES = 25 * 1024 * 1024; // 25MB

export const ID_CARD_STORAGE_ROOT = path.resolve(
  process.cwd(),
  "storage",
  "id-cards"
);

export type IdCardFileKind = "IMAGE" | "PDF";

interface FormatSpec {
  mime: string;
  acceptedMimes: string[];
  kind: IdCardFileKind;
  verifyMagic?: (buf: Buffer) => boolean;
}

function isIsoBmffBrand(buf: Buffer, brands: string[]): boolean {
  if (buf.length < 12) return false;
  if (buf.subarray(4, 8).toString("ascii") !== "ftyp") return false;
  const major = buf.subarray(8, 12).toString("ascii");
  if (brands.includes(major)) return true;
  // Also check compatible brands list starting at byte 16
  for (let i = 16; i + 4 <= Math.min(buf.length, 64); i += 4) {
    const compat = buf.subarray(i, i + 4).toString("ascii");
    if (brands.includes(compat)) return true;
  }
  return false;
}

function isJpeg(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function isPng(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function isWebp(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

function isGif(buf: Buffer): boolean {
  if (buf.length < 6) return false;
  const header = buf.subarray(0, 6).toString("ascii");
  return header === "GIF87a" || header === "GIF89a";
}

function isBmp(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d;
}

function isTiff(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const le = buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00;
  const be = buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a;
  return le || be;
}

function isIco(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const ico = buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00;
  return ico || isPng(buf);
}

function isAvif(buf: Buffer): boolean {
  return isIsoBmffBrand(buf, ["avif", "avis", "MA1B", "MA1A"]);
}

function isHeicOrHeif(buf: Buffer): boolean {
  return isIsoBmffBrand(buf, ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "heif"]);
}

function isJxl(buf: Buffer): boolean {
  if (buf.length < 2) return false;
  if (buf[0] === 0xff && buf[1] === 0x0a) return true;
  return (
    buf.length >= 12 &&
    buf[0] === 0x00 &&
    buf[1] === 0x00 &&
    buf[2] === 0x00 &&
    buf[3] === 0x0c &&
    buf.subarray(4, 8).toString("ascii") === "JXL "
  );
}

function isJp2(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf[0] === 0x00 &&
    buf[1] === 0x00 &&
    buf[2] === 0x00 &&
    buf[3] === 0x0c &&
    buf[4] === 0x6a &&
    buf[5] === 0x50 &&
    buf[6] === 0x20 &&
    buf[7] === 0x20
  );
}

function isPsd(buf: Buffer): boolean {
  return buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "8BPS";
}

function isPdf(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  // Allow leading UTF-8 BOM or whitespace before %PDF-
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

function isSvgText(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 4096)).toString("utf8").trim().toLowerCase();
  return sample.includes("<svg") && !sample.includes("<!doctype html") && !sample.includes("<html");
}

/**
 * Strips potentially active script content from SVG files so they remain safe when viewed inline.
 */
export function sanitizeSvgBuffer(buf: Buffer): Buffer {
  let svg = buf.toString("utf8");
  svg = svg.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "");
  svg = svg.replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, "");
  svg = svg.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  svg = svg.replace(/(href|xlink:href)\s*=\s*(['"])\s*(?:javascript|vbscript|data:text\/html)[^'"]*\2/gi, "$1=$2#$2");
  return Buffer.from(svg, "utf8");
}

const KNOWN_FORMATS: Record<string, FormatSpec> = {
  ".pdf": { mime: "application/pdf", acceptedMimes: ["application/pdf"], kind: "PDF", verifyMagic: isPdf },
  ".jpg": { mime: "image/jpeg", acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"], kind: "IMAGE", verifyMagic: isJpeg },
  ".jpeg": { mime: "image/jpeg", acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"], kind: "IMAGE", verifyMagic: isJpeg },
  ".jpe": { mime: "image/jpeg", acceptedMimes: ["image/jpeg", "image/jpg"], kind: "IMAGE", verifyMagic: isJpeg },
  ".jfif": { mime: "image/jpeg", acceptedMimes: ["image/jpeg", "image/pjpeg"], kind: "IMAGE", verifyMagic: isJpeg },
  ".png": { mime: "image/png", acceptedMimes: ["image/png", "image/x-png"], kind: "IMAGE", verifyMagic: isPng },
  ".apng": { mime: "image/apng", acceptedMimes: ["image/apng", "image/png"], kind: "IMAGE", verifyMagic: isPng },
  ".webp": { mime: "image/webp", acceptedMimes: ["image/webp"], kind: "IMAGE", verifyMagic: isWebp },
  ".gif": { mime: "image/gif", acceptedMimes: ["image/gif"], kind: "IMAGE", verifyMagic: isGif },
  ".bmp": { mime: "image/bmp", acceptedMimes: ["image/bmp", "image/x-ms-bmp", "image/x-windows-bmp"], kind: "IMAGE", verifyMagic: isBmp },
  ".dib": { mime: "image/bmp", acceptedMimes: ["image/bmp", "image/x-ms-bmp"], kind: "IMAGE", verifyMagic: isBmp },
  ".tif": { mime: "image/tiff", acceptedMimes: ["image/tiff", "image/x-tiff"], kind: "IMAGE", verifyMagic: isTiff },
  ".tiff": { mime: "image/tiff", acceptedMimes: ["image/tiff", "image/x-tiff"], kind: "IMAGE", verifyMagic: isTiff },
  ".avif": { mime: "image/avif", acceptedMimes: ["image/avif", "image/avif-sequence"], kind: "IMAGE", verifyMagic: isAvif },
  ".heic": { mime: "image/heic", acceptedMimes: ["image/heic", "image/heic-sequence", "image/heif"], kind: "IMAGE", verifyMagic: isHeicOrHeif },
  ".heif": { mime: "image/heif", acceptedMimes: ["image/heif", "image/heif-sequence", "image/heic"], kind: "IMAGE", verifyMagic: isHeicOrHeif },
  ".hif": { mime: "image/heif", acceptedMimes: ["image/heif", "image/heic"], kind: "IMAGE", verifyMagic: isHeicOrHeif },
  ".ico": { mime: "image/x-icon", acceptedMimes: ["image/x-icon", "image/vnd.microsoft.icon"], kind: "IMAGE", verifyMagic: isIco },
  ".cur": { mime: "image/x-icon", acceptedMimes: ["image/x-icon", "image/vnd.microsoft.icon"], kind: "IMAGE", verifyMagic: isIco },
  ".svg": { mime: "image/svg+xml", acceptedMimes: ["image/svg+xml"], kind: "IMAGE", verifyMagic: isSvgText },
  ".jxl": { mime: "image/jxl", acceptedMimes: ["image/jxl"], kind: "IMAGE", verifyMagic: isJxl },
  ".jp2": { mime: "image/jp2", acceptedMimes: ["image/jp2", "image/jpx"], kind: "IMAGE", verifyMagic: isJp2 },
  ".j2k": { mime: "image/jp2", acceptedMimes: ["image/jp2"], kind: "IMAGE", verifyMagic: isJp2 },
  ".psd": { mime: "image/vnd.adobe.photoshop", acceptedMimes: ["image/vnd.adobe.photoshop", "application/x-photoshop"], kind: "IMAGE", verifyMagic: isPsd },
  ".tga": { mime: "image/x-tga", acceptedMimes: ["image/x-tga", "image/tga", "image/x-targa"], kind: "IMAGE" },
};

const EXTRA_SAFE_IMAGE_EXTS = new Set([
  ".pcx",
  ".ppm",
  ".pgm",
  ".pbm",
  ".pnm",
  ".xbm",
  ".xpm",
  ".raw",
  ".dng",
  ".cr2",
  ".nef",
  ".arw",
  ".orf",
  ".rw2",
]);

const BLOCKED_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".ps1",
  ".php",
  ".jsp",
  ".asp",
  ".aspx",
  ".xml",
  ".msi",
  ".vbs",
]);

function looksLikeDangerousMarkupOrScript(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 512)).toString("utf8").trim().toLowerCase();
  return (
    sample.startsWith("<!doctype html") ||
    sample.startsWith("<html") ||
    sample.startsWith("<script") ||
    sample.startsWith("<?php")
  );
}

/**
 * Validates any company ID card upload: supports PDF and every standard/extended image format.
 */
export function validateIdCardUpload(
  originalName: string,
  mimeType: string,
  buffer: Buffer
):
  | { ok: true; ext: string; safeMime: string; kind: IdCardFileKind; processedBuffer: Buffer }
  | { ok: false; error: string } {
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: "Uploaded file is empty." };
  }
  if (buffer.length > MAX_ID_CARD_BYTES) {
    const mb = (buffer.length / (1024 * 1024)).toFixed(2);
    return { ok: false, error: `File size (${mb} MB) exceeds the 25 MB limit.` };
  }

  let ext = path.extname(originalName || "").toLowerCase();
  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();

  // Infer extension from MIME if missing
  if (!ext && normalizedMime) {
    const mimeToExt: Record<string, string> = {
      "application/pdf": ".pdf",
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp",
      "image/gif": ".gif",
      "image/bmp": ".bmp",
      "image/tiff": ".tiff",
      "image/avif": ".avif",
      "image/heic": ".heic",
      "image/heif": ".heif",
      "image/svg+xml": ".svg",
      "image/x-icon": ".ico",
    };
    ext = mimeToExt[normalizedMime] || "";
  }

  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Unsupported or unsafe file type "${ext || "unknown"}". Upload any image format (JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, SVG, ICO, etc.) or PDF.`,
    };
  }

  const known = KNOWN_FORMATS[ext];
  if (known) {
    if (
      normalizedMime &&
      normalizedMime !== "application/octet-stream" &&
      !normalizedMime.startsWith("image/") &&
      normalizedMime !== "application/pdf" &&
      !known.acceptedMimes.includes(normalizedMime)
    ) {
      return {
        ok: false,
        error: `MIME type "${normalizedMime}" does not match extension "${ext}".`,
      };
    }

    if (known.verifyMagic && !known.verifyMagic(buffer)) {
      return {
        ok: false,
        error: `File signature does not match "${ext}". Please upload a valid ${ext.toUpperCase()} file.`,
      };
    }

    if (ext === ".svg") {
      return {
        ok: true,
        ext,
        safeMime: known.mime,
        kind: known.kind,
        processedBuffer: sanitizeSvgBuffer(buffer),
      };
    }

    return {
      ok: true,
      ext,
      safeMime: known.mime,
      kind: known.kind,
      processedBuffer: buffer,
    };
  }

  // Fallback for additional image/* formats (e.g. .dng, .raw, .ppm, or browser-recognized image/*)
  if (
    (EXTRA_SAFE_IMAGE_EXTS.has(ext) || normalizedMime.startsWith("image/")) &&
    !looksLikeDangerousMarkupOrScript(buffer)
  ) {
    return {
      ok: true,
      ext,
      safeMime: normalizedMime.startsWith("image/") ? normalizedMime : "application/octet-stream",
      kind: "IMAGE",
      processedBuffer: buffer,
    };
  }

  return {
    ok: false,
    error: `Unsupported file extension "${ext}". Allowed: PDF and any image format.`,
  };
}

const SHORT_TOKEN_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Generates a compact 6-character URL-safe token (~34.2 billion combinations)
 * omitting visually ambiguous characters (0, O, 1, l, I) so short QR/barcodes
 * stay small enough to print on physical ID cards.
 */
export function generateShareToken(length = 6): string {
  let token = "";
  for (let i = 0; i < length; i++) {
    token += SHORT_TOKEN_ALPHABET[crypto.randomInt(SHORT_TOKEN_ALPHABET.length)];
  }
  return token;
}

/**
 * Resolves a stored ID card path strictly inside ID_CARD_STORAGE_ROOT/<safeOrgId>/...
 */
export function resolveSafeIdCardPath(storagePath: string, organizationId: string): string | null {
  if (!storagePath || storagePath.includes("\0")) return null;
  const trimmed = storagePath.trim().replace(/\\/g, "/");
  const prefix = "storage/id-cards/";
  if (!trimmed.startsWith(prefix)) return null;

  const rel = trimmed.slice(prefix.length);
  if (!rel || rel.includes("..") || path.isAbsolute(rel)) return null;

  const safeOrgDir = path.resolve(ID_CARD_STORAGE_ROOT, sanitizeSegment(organizationId));
  const exactOrgDir = path.resolve(ID_CARD_STORAGE_ROOT, path.basename(organizationId));
  const candidate = path.resolve(ID_CARD_STORAGE_ROOT, rel);

  const inRoot = candidate.startsWith(ID_CARD_STORAGE_ROOT + path.sep);
  const inSafeOrg = candidate.startsWith(safeOrgDir + path.sep);
  const inExactOrg = candidate.startsWith(exactOrgDir + path.sep);

  if (!inRoot || (!inSafeOrg && !inExactOrg)) {
    return null;
  }
  return candidate;
}

/**
 * Resolves the exact binary bytes for an ID card file.
 * Reads from disk cache first; if Hostinger/container disk was wiped on redeploy,
 * automatically restores from persistent DB `fileData` (base64) and warms disk cache.
 */
export async function resolveIdCardFileBuffer(record: {
  storagePath: string;
  organizationId: string;
  fileData?: string | null;
}): Promise<Buffer | null> {
  const safePath = resolveSafeIdCardPath(record.storagePath, record.organizationId);
  if (safePath) {
    try {
      return await fs.readFile(safePath);
    } catch {
      // Disk file missing (e.g. ephemeral container redeploy); fall back to DB fileData
    }
  }

  if (record.fileData && record.fileData.length > 0) {
    const buffer = Buffer.from(record.fileData, "base64");
    if (buffer.length > 0) {
      if (safePath) {
        try {
          await fs.mkdir(path.dirname(safePath), { recursive: true });
          await fs.writeFile(safePath, buffer);
        } catch {
          // Best-effort disk cache rehydration
        }
      }
      return buffer;
    }
  }

  return null;
}
