import path from "path";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10MB

export const EMPLOYEE_DOC_STORAGE_ROOT = path.resolve(
  process.cwd(),
  "storage",
  "employee-documents"
);

const ALLOWED_EXT_MIME: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".png": ["image/png"],
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".webp": ["image/webp"],
  ".doc": ["application/msword", "application/octet-stream"],
  ".docx": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip",
    "application/octet-stream",
  ],
};

const BLOCKED_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".svg",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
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
]);

export function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
}

export function validateUploadFile(
  originalName: string,
  mimeType: string,
  buffer: Buffer
): { ok: true; ext: string; safeMime: string } | { ok: false; error: string } {
  const ext = path.extname(originalName || "").toLowerCase();
  if (!ext || BLOCKED_EXTENSIONS.has(ext) || !ALLOWED_EXT_MIME[ext]) {
    return {
      ok: false,
      error: `Unsupported or unsafe file extension "${ext || "none"}". Allowed: PDF, PNG, JPG, JPEG, WEBP, DOC, DOCX.`,
    };
  }

  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();
  const allowedMimes = ALLOWED_EXT_MIME[ext];
  if (normalizedMime && normalizedMime !== "application/octet-stream" && !allowedMimes.includes(normalizedMime)) {
    return {
      ok: false,
      error: `File MIME type "${normalizedMime}" does not match extension "${ext}".`,
    };
  }

  if (!verifyMagicBytes(ext, buffer)) {
    return {
      ok: false,
      error: `File content signature does not match declared extension "${ext}".`,
    };
  }

  return {
    ok: true,
    ext,
    safeMime: allowedMimes[0],
  };
}

export function verifyMagicBytes(ext: string, buffer: Buffer): boolean {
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
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case ".jpg":
    case ".jpeg":
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case ".webp":
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case ".doc":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
      );
    case ".docx":
      return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05);
    default:
      return false;
  }
}

/**
 * Resolves a stored employee document path strictly within EMPLOYEE_DOC_STORAGE_ROOT/<safeEmployeeId>/...
 * Rejects traversal (".."), absolute escapes, and mismatched employee directories.
 */
export function resolveSafeEmployeeDocPath(fileUrl: string, employeeId: string): string | null {
  if (!fileUrl || fileUrl.includes("\0")) return null;
  const trimmed = fileUrl.trim();
  let rel = "";
  if (trimmed.startsWith("storage/employee-documents/")) {
    rel = trimmed.slice("storage/employee-documents/".length);
  } else if (trimmed.startsWith("/uploads/employee-documents/")) {
    rel = trimmed.slice("/uploads/employee-documents/".length);
  } else if (trimmed.startsWith("uploads/employee-documents/")) {
    rel = trimmed.slice("uploads/employee-documents/".length);
  } else {
    return null;
  }

  // Normalize slashes and enforce containment inside root + employee directory
  const normalizedRel = rel.replace(/\\/g, "/");
  if (normalizedRel.includes("..") || path.isAbsolute(normalizedRel)) {
    return null;
  }

  const safeEmpDir = path.resolve(EMPLOYEE_DOC_STORAGE_ROOT, sanitizeSegment(employeeId));
  // Match raw employeeId directory if legacy records used exact ID
  const exactEmpDir = path.resolve(EMPLOYEE_DOC_STORAGE_ROOT, path.basename(employeeId));
  const candidate = path.resolve(EMPLOYEE_DOC_STORAGE_ROOT, normalizedRel);

  const inSafeDir = candidate.startsWith(safeEmpDir + path.sep);
  const inExactDir = candidate.startsWith(exactEmpDir + path.sep);
  const inRoot = candidate.startsWith(EMPLOYEE_DOC_STORAGE_ROOT + path.sep);
  if (!inRoot || (!inSafeDir && !inExactDir)) {
    return null;
  }
  return candidate;
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
