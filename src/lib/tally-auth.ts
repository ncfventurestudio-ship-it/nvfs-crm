import crypto from "crypto";
import { NextRequest } from "next/server";
import { db, runWithDbTarget, DbTarget, isNareeMysqlConfigured } from "@/lib/db";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { PERMISSIONS, Permission, hasPermission } from "@/lib/rbac";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { AuthenticatedUser } from "@/types";

export const TALLY_PERMISSIONS = {
  VIEW: PERMISSIONS.TALLY_VIEW,
  CONFIGURE: PERMISSIONS.TALLY_CONFIGURE,
  INVOICE_UPLOAD: PERMISSIONS.TALLY_INVOICE_UPLOAD,
  ENTRY_EDIT: PERMISSIONS.TALLY_ENTRY_EDIT,
  VOUCHER_APPROVE: PERMISSIONS.TALLY_VOUCHER_APPROVE,
  VOUCHER_POST: PERMISSIONS.TALLY_VOUCHER_POST,
  BACKUP_MANAGE: PERMISSIONS.TALLY_BACKUP_MANAGE,
  BACKUP_DOWNLOAD: PERMISSIONS.TALLY_BACKUP_DOWNLOAD,
  BACKUP_RESTORE: PERMISSIONS.TALLY_BACKUP_RESTORE,
  BACKUP_DELETE: PERMISSIONS.TALLY_BACKUP_DELETE,
} as const;

export type TallyPermissionKey = keyof typeof TALLY_PERMISSIONS;

export class TallyAuthError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 403, code = "FORBIDDEN") {
    super(message);
    this.name = "TallyAuthError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Evaluates a single granular Tally permission strictly against the user's role/DB permissions.
 * - SUPER_ADMIN always allowed.
 * - If the user has explicit `tally:*` permission grants (or wildcard `*`), honor them strictly
 *   so scoped accountants cannot escalate beyond assigned permissions.
 * - Otherwise, fall back to role defaults (so CFO/ADMIN/CEO work even before DB permission rows
 *   are seeded) and allow finance-authorized accounts staff baseline view/setup/backup access
 *   without auto-granting destructive approve/post/restore/delete actions.
 */
export function hasTallyPermission(user: AuthenticatedUser | null | undefined, perm: Permission): boolean {
  if (!user || !user.isActive) return false;
  if (user.roleCode === "SUPER_ADMIN") return true;

  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (perms.includes("*") || perms.includes(perm)) return true;

  const hasExplicitTallyGrants = perms.some((p) => p.startsWith("tally:"));
  if (hasExplicitTallyGrants) {
    return false;
  }

  // No explicit tally:* overrides in DB -> evaluate role defaults
  if (hasPermission(user.roleCode as any, perm)) {
    return true;
  }

  // Finance/Accounts staff (e.g. Senior Accountant & Ledger Specialist) without seeded tally:* rows
  if (perm === TALLY_PERMISSIONS.VIEW && isFinanceAuthorized(user, false)) {
    return true;
  }

  const financeWriteSafe: Permission[] = [
    TALLY_PERMISSIONS.CONFIGURE,
    TALLY_PERMISSIONS.INVOICE_UPLOAD,
    TALLY_PERMISSIONS.ENTRY_EDIT,
    TALLY_PERMISSIONS.BACKUP_MANAGE,
    TALLY_PERMISSIONS.BACKUP_DOWNLOAD,
  ];
  if (financeWriteSafe.includes(perm) && isFinanceAuthorized(user, true)) {
    return true;
  }

  return false;
}

/**
 * Returns the full capability map for the active user so the Accounts UI only enables authorized actions.
 */
export function getTallyPermissionMap(user: AuthenticatedUser | null | undefined) {
  return {
    view: hasTallyPermission(user, TALLY_PERMISSIONS.VIEW),
    configure: hasTallyPermission(user, TALLY_PERMISSIONS.CONFIGURE),
    invoiceUpload: hasTallyPermission(user, TALLY_PERMISSIONS.INVOICE_UPLOAD),
    entryEdit: hasTallyPermission(user, TALLY_PERMISSIONS.ENTRY_EDIT),
    voucherApprove: hasTallyPermission(user, TALLY_PERMISSIONS.VOUCHER_APPROVE),
    voucherPost: hasTallyPermission(user, TALLY_PERMISSIONS.VOUCHER_POST),
    backupManage: hasTallyPermission(user, TALLY_PERMISSIONS.BACKUP_MANAGE),
    backupDownload: hasTallyPermission(user, TALLY_PERMISSIONS.BACKUP_DOWNLOAD),
    backupRestore: hasTallyPermission(user, TALLY_PERMISSIONS.BACKUP_RESTORE),
    backupDelete: hasTallyPermission(user, TALLY_PERMISSIONS.BACKUP_DELETE),
  };
}

/**
 * Authenticates the request, enforces strict company isolation, and checks a granular Tally permission.
 * Only SUPER_ADMIN may access another company's Tally data by supplying companyId.
 */
export async function requireTallyAccess(
  perm: Permission,
  requestedCompanyId?: string | null
): Promise<{ user: AuthenticatedUser; orgId: string; permissions: ReturnType<typeof getTallyPermissionMap> }> {
  const user = await getCurrentUser();
  if (!user || !user.isActive) {
    throw new TallyAuthError("Unauthorized: Active session required", 401, "UNAUTHORIZED");
  }

  // Strictly enforce granular permission first
  if (!hasTallyPermission(user, perm)) {
    throw new TallyAuthError(
      `Forbidden: Missing required Tally permission '${perm}'`,
      403,
      "FORBIDDEN"
    );
  }

  // Strictly isolate company access
  const normalizedRequested =
    requestedCompanyId && requestedCompanyId !== "ALL" ? requestedCompanyId.trim() : undefined;

  let orgId: string;
  try {
    orgId = resolveAuthorizedOrgId(user, normalizedRequested);
  } catch (err) {
    if (err instanceof TenantIsolationError) {
      throw new TallyAuthError(err.message, 403, "TENANT_ISOLATION");
    }
    throw err;
  }

  return {
    user,
    orgId,
    permissions: getTallyPermissionMap(user),
  };
}

/**
 * Resolves the appropriate DB target ("nfvs" vs "naree") for a given organizationId if dual MySQL is active.
 */
export async function resolveDbTargetByOrgId(orgId: string): Promise<DbTarget> {
  if (!isNareeMysqlConfigured()) return "nfvs";
  if (orgId.toLowerCase().includes("naree")) return "naree";
  try {
    const inNaree = await runWithDbTarget("naree", () =>
      db.organization.findUnique({ where: { id: orgId }, select: { id: true } })
    );
    if (inNaree) return "naree";
  } catch {
    // Fallback to primary nfvs target
  }
  return "nfvs";
}

/**
 * Generates a high-entropy Windows connector token (prefix `tly_`), its display prefix, and SHA-256 hash.
 */
export function generateConnectorToken(): {
  plainToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const random = crypto.randomBytes(32).toString("hex");
  const plainToken = `tly_${random}`;
  const tokenPrefix = `${plainToken.slice(0, 12)}...${plainToken.slice(-4)}`;
  const tokenHash = hashConnectorToken(plainToken);
  return { plainToken, tokenPrefix, tokenHash };
}

export function hashConnectorToken(token: string): string {
  return crypto.createHash("sha256").update(token.trim()).digest("hex");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

/**
 * Authenticates an incoming Windows TallyPrime connector request using `Authorization: Bearer tly_...`
 * or `x-tally-connector-token`, verifying against SHA-256 hash stored per company.
 */
export async function authenticateConnectorRequest(req: NextRequest): Promise<{
  organizationId: string;
  connectionId: string;
  dbTarget: DbTarget;
}> {
  const authHeader = req.headers.get("authorization") || "";
  const headerToken = req.headers.get("x-tally-connector-token") || "";
  const rawToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : headerToken.trim();

  if (!rawToken || !rawToken.startsWith("tly_") || rawToken.length < 32) {
    throw new TallyAuthError("Unauthorized: Valid Tally connector token required", 401, "UNAUTHORIZED");
  }

  const candidateHash = hashConnectorToken(rawToken);
  const targets: DbTarget[] = isNareeMysqlConfigured() ? ["nfvs", "naree"] : ["nfvs"];

  for (const target of targets) {
    try {
      const conn = await runWithDbTarget(target, () =>
        db.tallyConnection.findFirst({
          where: {
            connectorTokenHash: candidateHash,
          },
          select: {
            id: true,
            organizationId: true,
            connectorTokenHash: true,
            isEnabled: true,
          },
        })
      );
      if (conn && conn.connectorTokenHash && timingSafeEqualHex(conn.connectorTokenHash, candidateHash)) {
        return {
          organizationId: conn.organizationId,
          connectionId: conn.id,
          dbTarget: target,
        };
      }
    } catch {
      // Try next DB target
    }
  }

  throw new TallyAuthError("Unauthorized: Invalid or revoked connector token", 401, "UNAUTHORIZED");
}

/**
 * Safe error mapping helper for API routes.
 */
export function getTallyErrorStatus(err: unknown): { status: number; code: string; message: string } {
  if (err instanceof TallyAuthError) {
    return { status: err.statusCode, code: err.code, message: err.message };
  }
  if (err instanceof TenantIsolationError) {
    return { status: 403, code: "TENANT_ISOLATION", message: err.message };
  }
  const msg = err instanceof Error ? err.message : "Unexpected Tally integration error";
  if (msg.includes("Unauthorized")) return { status: 401, code: "UNAUTHORIZED", message: msg };
  if (msg.includes("Forbidden")) return { status: 403, code: "FORBIDDEN", message: msg };
  if (msg.includes("not found") || msg.includes("Not found")) return { status: 404, code: "NOT_FOUND", message: msg };
  if (msg.includes("protected") || msg.includes("Duplicate") || msg.includes("already exists")) {
    return { status: 409, code: "CONFLICT", message: msg };
  }
  return { status: 400, code: "BAD_REQUEST", message: msg };
}
