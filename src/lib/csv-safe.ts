/**
 * Neutralizes spreadsheet CSV formula injection (CWE-1236) and safely quotes values.
 */
export function csvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export const CSV_SECURITY_HEADERS = {
  "Cache-Control": "private, no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
} as const;
