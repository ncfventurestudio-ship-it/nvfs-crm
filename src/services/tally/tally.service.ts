import crypto from "crypto";
import { db } from "@/lib/db";
import { AuditService } from "@/services/audit.service";
import { generateConnectorToken } from "@/lib/tally-auth";
import {
  buildImportVoucherXml,
  inferGroupCategory,
  parseTallyDate,
  TALLY_VOUCHER_TYPES,
  TallyCompanyInfo,
  TallyLedgerXmlRecord,
  TallyMasterXmlRecord,
  TallyVoucherEntryLine,
  TallyVoucherType,
} from "@/lib/tally-xml";
import { buildTallyEndpointUrl, TallyConnectorClient } from "./tally-connector-client";
import { AuthenticatedUser } from "@/types";

const HEARTBEAT_ONLINE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export function sanitizeConnectionForClient(conn: any) {
  if (!conn) return null;
  const heartbeatFresh =
    conn.lastHeartbeatAt && Date.now() - new Date(conn.lastHeartbeatAt).getTime() <= HEARTBEAT_ONLINE_WINDOW_MS;
  return {
    id: conn.id,
    organizationId: conn.organizationId,
    connectorName: conn.connectorName,
    connectorId: conn.connectorId,
    connectorTokenPrefix: conn.connectorTokenPrefix,
    hasToken: Boolean(conn.connectorTokenHash),
    connectorVersion: conn.connectorVersion,
    host: conn.host,
    port: conn.port,
    tallyVersion: conn.tallyVersion,
    status: conn.status,
    isEnabled: conn.isEnabled,
    connectorOnline: Boolean(heartbeatFresh),
    autoSyncEnabled: conn.autoSyncEnabled,
    syncIntervalMinutes: conn.syncIntervalMinutes,
    syncDirection: conn.syncDirection,
    nextScheduledSyncAt: conn.nextScheduledSyncAt,
    lastHeartbeatAt: conn.lastHeartbeatAt,
    lastSuccessfulSyncAt: conn.lastSuccessfulSyncAt,
    lastLatencyMs: conn.lastLatencyMs,
    lastError: conn.lastError,
    backupFolderPath: conn.backupFolderPath,
    backupAutoDetect: conn.backupAutoDetect,
    backupRetentionCount: conn.backupRetentionCount,
    backupRetentionDays: conn.backupRetentionDays,
    updatedAt: conn.updatedAt,
  };
}

export function computeVoucherIdempotencyKey(
  voucherType: string,
  voucherNumber: string,
  voucherDate: Date,
  totalAmount: number,
  sourceId?: string | null
): string {
  const base = sourceId
    ? `src:${voucherType}:${sourceId}`
    : `vch:${voucherType}:${voucherNumber.trim().toUpperCase()}:${voucherDate.toISOString().split("T")[0]}:${totalAmount.toFixed(2)}`;
  return crypto.createHash("sha256").update(base).digest("hex").slice(0, 48);
}

export const TallyService = {
  /**
   * Aggregated overview status for the existing Accounts Overview dashboard strip.
   */
  async getOverview(orgId: string) {
    const [
      organization,
      connection,
      mappingsCount,
      pendingVouchers,
      failedVouchers,
      syncedVouchers,
      invoicesProcessing,
      invoicesNeedsReview,
      invoicesApproved,
      latestBackup,
      failedBackups,
      failedQueueCount,
      lastSyncJob,
      ledgersCount,
      mastersCount,
    ] = await Promise.all([
      db.organization.findUnique({
        where: { id: orgId },
        select: { id: true, name: true, code: true, currency: true },
      }),
      db.tallyConnection.findUnique({ where: { organizationId: orgId } }),
      db.tallyCompanyMapping.count({ where: { organizationId: orgId, isActive: true } }),
      db.tallyVoucher.count({
        where: { organizationId: orgId, status: { in: ["DRAFT", "PENDING_APPROVAL", "APPROVED", "QUEUED"] } },
      }),
      db.tallyVoucher.count({ where: { organizationId: orgId, status: "FAILED" } }),
      db.tallyVoucher.count({ where: { organizationId: orgId, status: "SYNCED" } }),
      db.tallyInvoiceImport.count({
        where: { organizationId: orgId, extractionStatus: { in: ["UPLOADED", "PROCESSING"] } },
      }),
      db.tallyInvoiceImport.count({
        where: { organizationId: orgId, extractionStatus: { in: ["EXTRACTED", "NEEDS_REVIEW"] } },
      }),
      db.tallyInvoiceImport.count({
        where: { organizationId: orgId, extractionStatus: { in: ["APPROVED", "POSTED"] } },
      }),
      db.tallyBackup.findFirst({
        where: { organizationId: orgId, status: { not: "DELETED" } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          versionNumber: true,
          fileName: true,
          status: true,
          isVerified: true,
          isProtected: true,
          fileSize: true,
          sha256Hash: true,
          backupDate: true,
          verifiedAt: true,
        },
      }),
      db.tallyBackup.count({ where: { organizationId: orgId, status: "FAILED" } }),
      db.tallySyncQueueItem.count({
        where: { organizationId: orgId, status: { in: ["FAILED", "DEAD_LETTER"] } },
      }),
      db.tallySyncJob.findFirst({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          direction: true,
          entityType: true,
          status: true,
          processedCount: true,
          failedCount: true,
          completedAt: true,
          createdAt: true,
        },
      }),
      db.tallyLedger.count({ where: { organizationId: orgId } }),
      db.tallyMasterItem.count({ where: { organizationId: orgId } }),
    ]);

    const alerts: Array<{ severity: "ERROR" | "WARN" | "INFO"; code: string; message: string; href: string }> = [];
    if (!connection || connection.status === "DISCONNECTED") {
      alerts.push({
        severity: "INFO",
        code: "TALLY_NOT_CONNECTED",
        message: "TallyPrime is not connected for this company yet.",
        href: "/app/accounts/tally",
      });
    } else if (connection.status === "ERROR") {
      alerts.push({
        severity: "ERROR",
        code: "TALLY_CONNECTION_ERROR",
        message: connection.lastError || "TallyPrime connector reported an error.",
        href: "/app/accounts/tally",
      });
    }
    if (failedQueueCount > 0 || failedVouchers > 0) {
      alerts.push({
        severity: "ERROR",
        code: "SYNC_FAILURES",
        message: `${failedQueueCount} failed sync queue item(s) and ${failedVouchers} failed voucher(s) need retry.`,
        href: "/app/accounts/tally/sync",
      });
    }
    if (failedBackups > 0) {
      alerts.push({
        severity: "ERROR",
        code: "BACKUP_FAILURES",
        message: `${failedBackups} Tally backup(s) failed verification.`,
        href: "/app/accounts/tally/backups",
      });
    }
    if (invoicesNeedsReview > 0) {
      alerts.push({
        severity: "WARN",
        code: "INVOICES_PENDING_REVIEW",
        message: `${invoicesNeedsReview} imported invoice(s) awaiting review & ledger mapping.`,
        href: "/app/accounts/tally/invoices",
      });
    }

    return {
      organization,
      connection: sanitizeConnectionForClient(connection),
      stats: {
        mappedCompanies: mappingsCount,
        ledgersCount,
        mastersCount,
        pendingVouchers,
        failedVouchers,
        syncedVouchers,
        invoicesProcessing,
        invoicesNeedsReview,
        invoicesApproved,
        failedQueueCount,
        failedBackups,
      },
      latestBackup,
      lastSyncJob,
      alerts,
    };
  },

  async getConnectionDetails(orgId: string) {
    const [connection, mappings] = await Promise.all([
      db.tallyConnection.findUnique({ where: { organizationId: orgId } }),
      db.tallyCompanyMapping.findMany({
        where: { organizationId: orgId },
        orderBy: [{ isDefault: "desc" }, { tallyCompanyName: "asc" }],
      }),
    ]);
    return {
      connection: sanitizeConnectionForClient(connection),
      mappings,
    };
  },

  async upsertConnection(
    orgId: string,
    user: AuthenticatedUser,
    input: {
      connectorName?: string;
      host?: string;
      port?: number;
      autoSyncEnabled?: boolean;
      syncIntervalMinutes?: number;
      syncDirection?: string;
      backupFolderPath?: string;
      backupAutoDetect?: boolean;
      backupRetentionCount?: number;
      backupRetentionDays?: number;
      isEnabled?: boolean;
      generateToken?: boolean;
    }
  ) {
    const safeHost = input.host ? input.host.trim() : undefined;
    const safePort = input.port !== undefined ? Number(input.port) : undefined;
    if (safeHost || safePort !== undefined) {
      buildTallyEndpointUrl(safeHost || "http://127.0.0.1", safePort ?? 9000);
    }

    const existing = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    const shouldGenerateToken = Boolean(input.generateToken) || !existing?.connectorTokenHash;
    const generated = shouldGenerateToken ? generateConnectorToken() : null;

    const interval = Math.max(5, Math.min(1440, Number(input.syncIntervalMinutes ?? existing?.syncIntervalMinutes ?? 60)));
    const nextScheduled =
      input.autoSyncEnabled ?? existing?.autoSyncEnabled
        ? new Date(Date.now() + interval * 60 * 1000)
        : null;

    const allowedDirections = ["CRM_TO_TALLY", "TALLY_TO_CRM", "BIDIRECTIONAL"];
    const syncDirection =
      input.syncDirection && allowedDirections.includes(input.syncDirection)
        ? input.syncDirection
        : existing?.syncDirection || "BIDIRECTIONAL";

    const data = {
      connectorName: input.connectorName?.trim() || existing?.connectorName || "TallyPrime Windows Connector",
      host: safeHost || existing?.host || "http://127.0.0.1",
      port: safePort ?? existing?.port ?? 9000,
      isEnabled: input.isEnabled ?? existing?.isEnabled ?? true,
      autoSyncEnabled: input.autoSyncEnabled ?? existing?.autoSyncEnabled ?? false,
      syncIntervalMinutes: interval,
      syncDirection,
      nextScheduledSyncAt: nextScheduled,
      backupFolderPath:
        input.backupFolderPath !== undefined ? input.backupFolderPath.trim() || null : existing?.backupFolderPath,
      backupAutoDetect: input.backupAutoDetect ?? existing?.backupAutoDetect ?? true,
      backupRetentionCount: Math.max(3, Math.min(365, Number(input.backupRetentionCount ?? existing?.backupRetentionCount ?? 15))),
      backupRetentionDays: Math.max(7, Math.min(3650, Number(input.backupRetentionDays ?? existing?.backupRetentionDays ?? 90))),
      updatedById: user.id,
      ...(generated
        ? {
            connectorTokenHash: generated.tokenHash,
            connectorTokenPrefix: generated.tokenPrefix,
          }
        : {}),
    };

    const connection = await db.tallyConnection.upsert({
      where: { organizationId: orgId },
      update: data,
      create: {
        organizationId: orgId,
        createdById: user.id,
        status: "DISCONNECTED",
        ...data,
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: generated ? "TALLY_CONNECTION_TOKEN_ROTATED" : "TALLY_CONNECTION_UPDATED",
      entity: "TallyConnection",
      entityId: connection.id,
      metadata: { host: connection.host, port: connection.port, autoSyncEnabled: connection.autoSyncEnabled },
    });

    return {
      connection: sanitizeConnectionForClient(connection),
      plainConnectorToken: generated?.plainToken || null,
    };
  },

  async disconnect(orgId: string, user: AuthenticatedUser) {
    const conn = await db.tallyConnection.upsert({
      where: { organizationId: orgId },
      update: {
        status: "DISCONNECTED",
        isEnabled: false,
        autoSyncEnabled: false,
        nextScheduledSyncAt: null,
        lastError: null,
        updatedById: user.id,
      },
      create: {
        organizationId: orgId,
        status: "DISCONNECTED",
        isEnabled: false,
        createdById: user.id,
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_DISCONNECTED",
      entity: "TallyConnection",
      entityId: conn.id,
    });

    return sanitizeConnectionForClient(conn);
  },

  /**
   * Tests live TallyPrime XML/HTTP connection (or checks Windows connector heartbeat) and persists detected companies.
   */
  async testConnection(orgId: string, user: AuthenticatedUser) {
    const conn = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    if (!conn) {
      throw new Error("TallyPrime connection is not configured yet for this company.");
    }

    const isLoopbackHost = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(conn.host.trim());
    const heartbeatFresh =
      conn.lastHeartbeatAt && Date.now() - new Date(conn.lastHeartbeatAt).getTime() <= HEARTBEAT_ONLINE_WINDOW_MS;

    // On cloud hosting, 127.0.0.1 points to the cloud server — not the user's TallyPrime Windows PC.
    // Check the Windows Connector heartbeat directly instead of failing with a misleading 5s timeout.
    if (process.env.NODE_ENV === "production" && isLoopbackHost) {
      if (heartbeatFresh) {
        const mappings = await db.tallyCompanyMapping.findMany({ where: { organizationId: orgId } });
        const updated = await db.tallyConnection.update({
          where: { id: conn.id },
          data: { status: "CONNECTED", lastError: null },
        });
        return {
          reachable: true,
          mode: "WINDOWS_CONNECTOR",
          latencyMs: conn.lastLatencyMs ?? null,
          detectedCompanies: mappings.map((m) => ({
            name: m.tallyCompanyName,
            guid: m.tallyCompanyGuid || undefined,
            companyNumber: m.tallyCompanyNumber || undefined,
            gstin: m.gstin || undefined,
            state: m.state || undefined,
          })),
          connection: sanitizeConnectionForClient(updated),
          note: "Connected via active Windows Connector heartbeat.",
        };
      }

      const lastSeen = conn.lastHeartbeatAt
        ? new Date(conn.lastHeartbeatAt).toLocaleString("en-IN")
        : "Never";
      const hint = `Waiting for Windows Connector heartbeat (last seen: ${lastSeen}). On your TallyPrime PC, unzip the latest One-Click Connector and double-click Install-And-Start.bat — re-downloading rotates the token, so always run the newest ZIP.`;
      const updated = await db.tallyConnection.update({
        where: { id: conn.id },
        data: { status: "DISCONNECTED", lastError: hint },
      });
      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "TALLY_CONNECTION_TESTED",
        entity: "TallyConnection",
        entityId: conn.id,
      });
      return {
        reachable: false,
        mode: "WINDOWS_CONNECTOR_OFFLINE",
        latencyMs: null,
        detectedCompanies: [],
        error: hint,
        connection: sanitizeConnectionForClient(updated),
      };
    }

    await db.tallyConnection.update({
      where: { id: conn.id },
      data: { status: "TESTING" },
    });

    try {
      const { companies, latencyMs } = await TallyConnectorClient.detectCompanies(conn.host, conn.port);
      if (companies.length > 0) {
        await this.upsertDetectedCompanies(orgId, companies);
      }
      const updated = await db.tallyConnection.update({
        where: { id: conn.id },
        data: {
          status: "CONNECTED",
          isEnabled: true,
          lastLatencyMs: latencyMs,
          lastHeartbeatAt: new Date(),
          lastError: null,
        },
      });
      return {
        reachable: true,
        mode: "DIRECT_XML_HTTP",
        latencyMs,
        detectedCompanies: companies,
        connection: sanitizeConnectionForClient(updated),
      };
    } catch (directErr) {
      const heartbeatFresh =
        conn.lastHeartbeatAt && Date.now() - new Date(conn.lastHeartbeatAt).getTime() <= HEARTBEAT_ONLINE_WINDOW_MS;
      const errMsg = directErr instanceof Error ? directErr.message : String(directErr);

      if (heartbeatFresh) {
        const mappings = await db.tallyCompanyMapping.findMany({ where: { organizationId: orgId } });
        const updated = await db.tallyConnection.update({
          where: { id: conn.id },
          data: { status: "CONNECTED", lastError: null },
        });
        return {
          reachable: true,
          mode: "WINDOWS_CONNECTOR",
          latencyMs: conn.lastLatencyMs ?? null,
          detectedCompanies: mappings.map((m) => ({
            name: m.tallyCompanyName,
            guid: m.tallyCompanyGuid || undefined,
            companyNumber: m.tallyCompanyNumber || undefined,
            gstin: m.gstin || undefined,
            state: m.state || undefined,
          })),
          connection: sanitizeConnectionForClient(updated),
          note: "Connected via active Windows Connector heartbeat (direct server HTTP not required).",
        };
      }

      const updated = await db.tallyConnection.update({
        where: { id: conn.id },
        data: {
          status: "ERROR",
          lastError: errMsg,
        },
      });
      return {
        reachable: false,
        mode: "UNREACHABLE",
        latencyMs: null,
        detectedCompanies: [],
        error: errMsg,
        connection: sanitizeConnectionForClient(updated),
      };
    } finally {
      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "TALLY_CONNECTION_TESTED",
        entity: "TallyConnection",
        entityId: conn.id,
      });
    }
  },

  async upsertDetectedCompanies(orgId: string, companies: TallyCompanyInfo[]) {
    const existingCount = await db.tallyCompanyMapping.count({ where: { organizationId: orgId } });
    const results = [];
    for (let i = 0; i < companies.length; i++) {
      const c = companies[i];
      if (!c.name?.trim()) continue;
      const saved = await db.tallyCompanyMapping.upsert({
        where: {
          organizationId_tallyCompanyName: {
            organizationId: orgId,
            tallyCompanyName: c.name.trim(),
          },
        },
        update: {
          tallyCompanyGuid: c.guid || undefined,
          tallyCompanyNumber: c.companyNumber || undefined,
          financialYearFrom: parseTallyDate(c.startingFrom) || undefined,
          booksFrom: parseTallyDate(c.booksFrom) || undefined,
          gstin: c.gstin || undefined,
          state: c.state || undefined,
          lastDetectedAt: new Date(),
        },
        create: {
          organizationId: orgId,
          tallyCompanyName: c.name.trim(),
          tallyCompanyGuid: c.guid || null,
          tallyCompanyNumber: c.companyNumber || null,
          financialYearFrom: parseTallyDate(c.startingFrom),
          booksFrom: parseTallyDate(c.booksFrom),
          gstin: c.gstin || null,
          state: c.state || null,
          isDefault: existingCount === 0 && i === 0,
          isActive: true,
          lastDetectedAt: new Date(),
        },
      });
      results.push(saved);
    }
    return results;
  },

  async upsertCompanyMapping(
    orgId: string,
    user: AuthenticatedUser,
    input: {
      id?: string;
      tallyCompanyName: string;
      tallyCompanyGuid?: string;
      tallyCompanyNumber?: string;
      gstin?: string;
      state?: string;
      currency?: string;
      isDefault?: boolean;
      isActive?: boolean;
    }
  ) {
    if (!input.tallyCompanyName?.trim()) {
      throw new Error("Tally company name is required.");
    }
    if (input.isDefault) {
      await db.tallyCompanyMapping.updateMany({
        where: { organizationId: orgId },
        data: { isDefault: false },
      });
    }
    const record = await db.tallyCompanyMapping.upsert({
      where: {
        organizationId_tallyCompanyName: {
          organizationId: orgId,
          tallyCompanyName: input.tallyCompanyName.trim(),
        },
      },
      update: {
        tallyCompanyGuid: input.tallyCompanyGuid ?? undefined,
        tallyCompanyNumber: input.tallyCompanyNumber ?? undefined,
        gstin: input.gstin ?? undefined,
        state: input.state ?? undefined,
        currency: input.currency || "INR",
        isDefault: input.isDefault ?? undefined,
        isActive: input.isActive ?? true,
      },
      create: {
        organizationId: orgId,
        tallyCompanyName: input.tallyCompanyName.trim(),
        tallyCompanyGuid: input.tallyCompanyGuid || null,
        tallyCompanyNumber: input.tallyCompanyNumber || null,
        gstin: input.gstin || null,
        state: input.state || null,
        currency: input.currency || "INR",
        isDefault: Boolean(input.isDefault),
        isActive: input.isActive ?? true,
      },
    });
    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_COMPANY_MAPPING_SAVED",
      entity: "TallyCompanyMapping",
      entityId: record.id,
      metadata: { tallyCompanyName: record.tallyCompanyName, isDefault: record.isDefault },
    });
    return record;
  },

  async importLedgers(orgId: string, ledgers: TallyLedgerXmlRecord[]) {
    const accounts = await db.account.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, code: true },
    });
    const accountByLower = new Map(accounts.map((a) => [a.name.trim().toLowerCase(), a.id]));

    let created = 0;
    let updated = 0;
    for (const l of ledgers) {
      if (!l.name?.trim()) continue;
      const existing = await db.tallyLedger.findUnique({
        where: { organizationId_name: { organizationId: orgId, name: l.name.trim() } },
      });
      const autoAccountId = existing?.accountId || accountByLower.get(l.name.trim().toLowerCase()) || null;
      await db.tallyLedger.upsert({
        where: { organizationId_name: { organizationId: orgId, name: l.name.trim() } },
        update: {
          parentGroup: l.parentGroup || "Primary",
          groupCategory: inferGroupCategory(l.parentGroup),
          openingBalance: Number(l.openingBalance || 0),
          closingBalance: Number(l.closingBalance || 0),
          balanceType: l.balanceType === "CR" ? "CR" : "DR",
          gstin: l.gstin || undefined,
          gstRegistrationType: l.gstRegistrationType || undefined,
          state: l.state || undefined,
          isBillWise: Boolean(l.isBillWise),
          tallyGuid: l.guid || undefined,
          alterId: l.alterId || undefined,
          accountId: autoAccountId || undefined,
          syncStatus: "SYNCED",
          lastSyncedAt: new Date(),
        },
        create: {
          organizationId: orgId,
          name: l.name.trim(),
          parentGroup: l.parentGroup || "Primary",
          groupCategory: inferGroupCategory(l.parentGroup),
          openingBalance: Number(l.openingBalance || 0),
          closingBalance: Number(l.closingBalance || 0),
          balanceType: l.balanceType === "CR" ? "CR" : "DR",
          gstin: l.gstin || null,
          gstRegistrationType: l.gstRegistrationType || null,
          state: l.state || null,
          isBillWise: Boolean(l.isBillWise),
          tallyGuid: l.guid || null,
          alterId: l.alterId || null,
          accountId: autoAccountId,
          syncStatus: "SYNCED",
          lastSyncedAt: new Date(),
        },
      });
      if (existing) updated++;
      else created++;
    }
    return { created, updated, total: created + updated };
  },

  async importMasters(orgId: string, masters: TallyMasterXmlRecord[]) {
    let created = 0;
    let updated = 0;
    for (const m of masters) {
      if (!m.name?.trim()) continue;
      const existing = await db.tallyMasterItem.findUnique({
        where: {
          organizationId_masterType_name: {
            organizationId: orgId,
            masterType: m.masterType,
            name: m.name.trim(),
          },
        },
      });
      await db.tallyMasterItem.upsert({
        where: {
          organizationId_masterType_name: {
            organizationId: orgId,
            masterType: m.masterType,
            name: m.name.trim(),
          },
        },
        update: {
          parentName: m.parentName || undefined,
          hsnSacCode: m.hsnSacCode || undefined,
          gstRate: m.gstRate ?? undefined,
          unit: m.unit || undefined,
          openingQty: m.openingQty ?? undefined,
          openingRate: m.openingRate ?? undefined,
          openingValue: m.openingValue ?? undefined,
          tallyGuid: m.guid || undefined,
          alterId: m.alterId || undefined,
          syncStatus: "SYNCED",
          lastSyncedAt: new Date(),
        },
        create: {
          organizationId: orgId,
          masterType: m.masterType,
          name: m.name.trim(),
          parentName: m.parentName || null,
          hsnSacCode: m.hsnSacCode || null,
          gstRate: m.gstRate || 0,
          unit: m.unit || null,
          openingQty: m.openingQty || 0,
          openingRate: m.openingRate || 0,
          openingValue: m.openingValue || 0,
          tallyGuid: m.guid || null,
          alterId: m.alterId || null,
          syncStatus: "SYNCED",
          lastSyncedAt: new Date(),
        },
      });
      if (existing) updated++;
      else created++;
    }
    return { created, updated, total: created + updated };
  },

  /**
   * Pulls CRM Chart of Accounts & Products into Tally masters staging for mapping when starting fresh.
   */
  async seedMastersFromCrm(orgId: string) {
    const [accounts, products, taxRates] = await Promise.all([
      db.account.findMany({ where: { organizationId: orgId } }),
      db.product.findMany({ where: { organizationId: orgId } }),
      db.taxRate.findMany({ where: { organizationId: orgId } }),
    ]);

    let ledgersSynced = 0;
    for (const acc of accounts) {
      const parentGroup =
        acc.type === "ASSET"
          ? acc.subcategory === "BANK"
            ? "Bank Accounts"
            : "Current Assets"
          : acc.type === "LIABILITY"
          ? acc.subcategory === "TAX_PAYABLE"
            ? "Duties & Taxes"
            : "Current Liabilities"
          : acc.type === "EQUITY"
          ? "Capital Account"
          : acc.type === "INCOME"
          ? "Sales Accounts"
          : "Indirect Expenses";

      await db.tallyLedger.upsert({
        where: { organizationId_name: { organizationId: orgId, name: acc.name.slice(0, 190) } },
        update: { accountId: acc.id, closingBalance: Math.abs(acc.balance || 0), lastSyncedAt: new Date() },
        create: {
          organizationId: orgId,
          accountId: acc.id,
          name: acc.name.slice(0, 190),
          parentGroup,
          groupCategory: acc.type,
          openingBalance: Math.abs(acc.balance || 0),
          closingBalance: Math.abs(acc.balance || 0),
          balanceType: acc.type === "ASSET" || acc.type === "EXPENSE" ? "DR" : "CR",
          syncStatus: "PENDING",
        },
      });
      ledgersSynced++;
    }

    const defaultGroups = [
      { name: "Bank Accounts", parentName: "Current Assets" },
      { name: "Sundry Debtors", parentName: "Current Assets" },
      { name: "Sundry Creditors", parentName: "Current Liabilities" },
      { name: "Duties & Taxes", parentName: "Current Liabilities" },
      { name: "Sales Accounts", parentName: "Primary" },
      { name: "Purchase Accounts", parentName: "Primary" },
      { name: "Indirect Expenses", parentName: "Primary" },
      { name: "Direct Expenses", parentName: "Primary" },
      { name: "Capital Account", parentName: "Primary" },
    ];
    let mastersSynced = 0;
    for (const g of defaultGroups) {
      await db.tallyMasterItem.upsert({
        where: {
          organizationId_masterType_name: {
            organizationId: orgId,
            masterType: "LEDGER_GROUP",
            name: g.name,
          },
        },
        update: {},
        create: {
          organizationId: orgId,
          masterType: "LEDGER_GROUP",
          name: g.name,
          parentName: g.parentName,
          syncStatus: "PENDING",
        },
      });
      mastersSynced++;
    }

    for (const vt of TALLY_VOUCHER_TYPES) {
      const vtName = vt
        .split("_")
        .map((p) => p[0] + p.slice(1).toLowerCase())
        .join(" ");
      await db.tallyMasterItem.upsert({
        where: {
          organizationId_masterType_name: {
            organizationId: orgId,
            masterType: "VOUCHER_TYPE",
            name: vtName,
          },
        },
        update: {},
        create: {
          organizationId: orgId,
          masterType: "VOUCHER_TYPE",
          name: vtName,
          parentName: vtName,
          crmEntityType: "VOUCHER_TYPE",
          syncStatus: "SYNCED",
          lastSyncedAt: new Date(),
        },
      });
      mastersSynced++;
    }

    for (const p of products) {
      await db.tallyMasterItem.upsert({
        where: {
          organizationId_masterType_name: {
            organizationId: orgId,
            masterType: "STOCK_ITEM",
            name: p.name.slice(0, 190),
          },
        },
        update: {
          code: p.sku || undefined,
          crmEntityType: "PRODUCT",
          crmEntityId: p.id,
        },
        create: {
          organizationId: orgId,
          masterType: "STOCK_ITEM",
          name: p.name.slice(0, 190),
          code: p.sku || null,
          parentName: "Primary",
          unit: p.unitOfMeasure || "Nos",
          openingRate: Number(p.costPrice || p.sellingPrice || 0),
          gstRate: taxRates[0]?.rate || 18,
          crmEntityType: "PRODUCT",
          crmEntityId: p.id,
          syncStatus: "PENDING",
        },
      });
      mastersSynced++;
    }

    return { ledgersSynced, mastersSynced };
  },

  /**
   * Creates a double-entry balanced Tally voucher with duplicate detection via idempotencyKey.
   */
  async createVoucher(
    orgId: string,
    user: AuthenticatedUser | { id: string; email?: string; roleCode?: string },
    input: {
      voucherType: TallyVoucherType;
      voucherNumber: string;
      voucherDate: Date | string;
      reference?: string | null;
      partyName?: string | null;
      partyGstin?: string | null;
      narration?: string | null;
      subtotal?: number;
      cgstAmount?: number;
      sgstAmount?: number;
      igstAmount?: number;
      cessAmount?: number;
      entries: TallyVoucherEntryLine[];
      sourceType?: string;
      sourceId?: string | null;
      syncDirection?: "CRM_TO_TALLY" | "TALLY_TO_CRM";
      status?: string;
    }
  ) {
    if (!TALLY_VOUCHER_TYPES.includes(input.voucherType)) {
      throw new Error(`Unsupported voucher type '${input.voucherType}'.`);
    }
    if (!input.voucherNumber?.trim()) {
      throw new Error("Voucher number is required.");
    }
    if (!Array.isArray(input.entries) || input.entries.length < 2) {
      throw new Error("A voucher must contain at least one DEBIT and one CREDIT entry.");
    }

    let debitSum = 0;
    let creditSum = 0;
    const cleanEntries: TallyVoucherEntryLine[] = [];
    for (const e of input.entries) {
      const amt = Number(e.amount || 0);
      if (!e.ledgerName?.trim() || !Number.isFinite(amt) || amt <= 0) {
        throw new Error("Every voucher line must have a ledger name and positive amount.");
      }
      if (e.side !== "DEBIT" && e.side !== "CREDIT") {
        throw new Error(`Invalid entry side '${e.side}'. Expected DEBIT or CREDIT.`);
      }
      if (e.side === "DEBIT") debitSum += amt;
      else creditSum += amt;
      cleanEntries.push({
        ledgerName: e.ledgerName.trim(),
        accountId: e.accountId || null,
        side: e.side,
        amount: Number(amt.toFixed(2)),
        hsnSacCode: e.hsnSacCode || null,
        gstRate: e.gstRate ?? null,
        taxType: e.taxType || "GENERAL",
        description: e.description || null,
      });
    }

    if (Math.abs(debitSum - creditSum) > 0.05) {
      throw new Error(
        `Unbalanced voucher: Total Debit (₹${debitSum.toFixed(2)}) must equal Total Credit (₹${creditSum.toFixed(2)}).`
      );
    }

    const vDate = new Date(input.voucherDate || Date.now());
    if (Number.isNaN(vDate.getTime())) throw new Error("Invalid voucher date.");

    const totalAmount = Number(debitSum.toFixed(2));
    const idempotencyKey = computeVoucherIdempotencyKey(
      input.voucherType,
      input.voucherNumber,
      vDate,
      totalAmount,
      input.sourceId
    );

    const existing = await db.tallyVoucher.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey } },
    });
    if (existing) {
      throw new Error(
        `Duplicate voucher detected: ${input.voucherType} #${input.voucherNumber} already exists (id: ${existing.id}).`
      );
    }

    const voucher = await db.tallyVoucher.create({
      data: {
        organizationId: orgId,
        voucherNumber: input.voucherNumber.trim(),
        voucherType: input.voucherType,
        voucherDate: vDate,
        reference: input.reference || null,
        partyName: input.partyName || null,
        partyGstin: input.partyGstin || null,
        narration: input.narration || null,
        subtotal: Number(input.subtotal ?? Math.max(0, totalAmount - Number(input.cgstAmount || 0) - Number(input.sgstAmount || 0) - Number(input.igstAmount || 0) - Number(input.cessAmount || 0))),
        cgstAmount: Number(input.cgstAmount || 0),
        sgstAmount: Number(input.sgstAmount || 0),
        igstAmount: Number(input.igstAmount || 0),
        cessAmount: Number(input.cessAmount || 0),
        totalAmount,
        entries: JSON.stringify(cleanEntries),
        status: input.status || "DRAFT",
        sourceType: input.sourceType || "MANUAL",
        sourceId: input.sourceId || null,
        idempotencyKey,
        syncDirection: input.syncDirection || "CRM_TO_TALLY",
        createdById: user.id,
        createdByName: user.email || user.id,
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_VOUCHER_CREATED",
      entity: "TallyVoucher",
      entityId: voucher.id,
      metadata: { voucherType: voucher.voucherType, voucherNumber: voucher.voucherNumber, totalAmount },
    });

    return voucher;
  },

  /**
   * Queues an approved voucher for TallyPrime synchronization (either direct push or Windows Connector pull).
   */
  async queueVoucherForSync(orgId: string, voucherId: string, user: AuthenticatedUser) {
    const voucher = await db.tallyVoucher.findFirst({
      where: { id: voucherId, organizationId: orgId },
    });
    if (!voucher) throw new Error("Voucher not found in active company.");
    if (voucher.status !== "APPROVED" && voucher.status !== "FAILED") {
      throw new Error(`Only APPROVED or FAILED vouchers can be posted to Tally (current: ${voucher.status}).`);
    }

    const mapping = await db.tallyCompanyMapping.findFirst({
      where: { organizationId: orgId, isActive: true },
      orderBy: { isDefault: "desc" },
    });
    const tallyCompanyName = mapping?.tallyCompanyName || "DEFAULT";

    let entries: TallyVoucherEntryLine[] = [];
    try {
      entries = JSON.parse(voucher.entries);
    } catch {
      throw new Error("Voucher entry lines JSON is corrupted.");
    }

    const xmlPayload = buildImportVoucherXml(tallyCompanyName, {
      voucherType: voucher.voucherType as TallyVoucherType,
      voucherNumber: voucher.voucherNumber,
      voucherDate: voucher.voucherDate,
      reference: voucher.reference,
      partyName: voucher.partyName,
      narration: voucher.narration,
      idempotencyKey: voucher.idempotencyKey,
      entries,
    });

    const job = await db.tallySyncJob.create({
      data: {
        organizationId: orgId,
        direction: "CRM_TO_TALLY",
        entityType: "VOUCHERS",
        triggerType: "MANUAL",
        status: "QUEUED",
        totalRecords: 1,
        triggeredById: user.id,
        triggeredByName: user.email,
        startedAt: new Date(),
      },
    });

    const queueItem = await db.tallySyncQueueItem.create({
      data: {
        organizationId: orgId,
        syncJobId: job.id,
        entityType: "VOUCHER",
        entityId: voucher.id,
        direction: "CRM_TO_TALLY",
        operation: "UPSERT",
        idempotencyKey: voucher.idempotencyKey,
        payload: xmlPayload,
        status: "PENDING",
      },
    });

    await db.tallyVoucher.update({
      where: { id: voucher.id },
      data: {
        status: "QUEUED",
        syncAttempts: { increment: 1 },
        postedAt: new Date(),
        lastError: null,
      },
    });

    // Attempt direct XML/HTTP push if TallyPrime is directly reachable on configured host/port
    const conn = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    if (conn && conn.isEnabled && mapping) {
      try {
        const pushRes = await TallyConnectorClient.pushVoucher(conn.host, conn.port, tallyCompanyName, {
          voucherType: voucher.voucherType as TallyVoucherType,
          voucherNumber: voucher.voucherNumber,
          voucherDate: voucher.voucherDate,
          reference: voucher.reference,
          partyName: voucher.partyName,
          narration: voucher.narration,
          idempotencyKey: voucher.idempotencyKey,
          entries,
        });
        if (pushRes.ok) {
          await db.$transaction([
            db.tallyVoucher.update({
              where: { id: voucher.id },
              data: { status: "SYNCED", syncedAt: new Date(), lastError: null },
            }),
            db.tallySyncQueueItem.update({
              where: { id: queueItem.id },
              data: { status: "COMPLETED", processedAt: new Date(), attemptCount: 1 },
            }),
            db.tallySyncJob.update({
              where: { id: job.id },
              data: { status: "COMPLETED", processedCount: 1, createdCount: pushRes.created, updatedCount: pushRes.altered, completedAt: new Date() },
            }),
            db.tallyConnection.update({
              where: { id: conn.id },
              data: { lastSuccessfulSyncAt: new Date(), status: "CONNECTED", lastError: null },
            }),
          ]);
          return { mode: "DIRECT_PUSH", status: "SYNCED", jobId: job.id, queueItemId: queueItem.id };
        }
      } catch {
        // Leave in QUEUED state for Windows Connector to pick up safely!
      }
    }

    return {
      mode: "QUEUED_FOR_CONNECTOR",
      status: "QUEUED",
      jobId: job.id,
      queueItemId: queueItem.id,
    };
  },

  /**
   * Executes a synchronization job (CRM→Tally, Tally→CRM, or Masters).
   */
  async runSyncJob(
    orgId: string,
    user: AuthenticatedUser,
    input: {
      direction: "CRM_TO_TALLY" | "TALLY_TO_CRM" | "BIDIRECTIONAL" | "MASTER_IMPORT";
      entityType?: "ALL" | "COMPANIES" | "LEDGERS" | "LEDGER_GROUPS" | "STOCK_ITEMS" | "VOUCHER_TYPES" | "VOUCHERS";
      triggerType?: "MANUAL" | "SCHEDULED" | "RETRY";
    }
  ) {
    const conn = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    const mapping = await db.tallyCompanyMapping.findFirst({
      where: { organizationId: orgId, isActive: true },
      orderBy: { isDefault: "desc" },
    });

    const entityType = input.entityType || "ALL";
    const job = await db.tallySyncJob.create({
      data: {
        organizationId: orgId,
        direction: input.direction,
        entityType,
        triggerType: input.triggerType || "MANUAL",
        status: "RUNNING",
        startedAt: new Date(),
        triggeredById: user.id,
        triggeredByName: user.email,
      },
    });

    let createdCount = 0;
    let updatedCount = 0;
    let skippedDuplicates = 0;
    let failedCount = 0;
    const errors: string[] = [];

    try {
      // If CRM_TO_TALLY or BIDIRECTIONAL, convert eligible CRM invoices/bills/journals not yet staged & queue approved vouchers
      if (input.direction === "CRM_TO_TALLY" || input.direction === "BIDIRECTIONAL") {
        if (entityType === "ALL" || entityType === "LEDGERS" || entityType === "STOCK_ITEMS") {
          const seeded = await this.seedMastersFromCrm(orgId);
          createdCount += seeded.ledgersSynced + seeded.mastersSynced;
        }
        if (entityType === "ALL" || entityType === "VOUCHERS") {
          // Stage CRM Invoices/Bills/Journals into TallyVoucher if not already present (duplicate-safe!)
          const crmInvoices = await db.invoice.findMany({
            where: { organizationId: orgId, status: { not: "VOID" } },
            include: {
              client: { select: { name: true, taxId: true } },
              vendor: { select: { displayName: true, taxId: true } },
            },
            take: 100,
          });
          for (const inv of crmInvoices) {
            const isPurchase = inv.invoiceType === "VENDOR_PURCHASE";
            const vType: TallyVoucherType = isPurchase ? "PURCHASE" : "SALES";
            const key = computeVoucherIdempotencyKey(vType, inv.invoiceNumber, inv.invoiceDate, inv.total, inv.id);
            const dup = await db.tallyVoucher.findUnique({
              where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: key } },
            });
            if (dup) {
              skippedDuplicates++;
              continue;
            }
            const halfTax = Number((inv.taxAmount / 2).toFixed(2));
            const partyName = isPurchase
              ? inv.vendor?.displayName || "Sundry Creditor"
              : inv.client?.name || "Sundry Debtor";
            const entries: TallyVoucherEntryLine[] = isPurchase
              ? [
                  { ledgerName: "Purchase Account", side: "DEBIT", amount: inv.subtotal, taxType: "TAXABLE" },
                  ...(halfTax > 0
                    ? [
                        { ledgerName: "Input CGST", side: "DEBIT" as const, amount: halfTax, taxType: "CGST" as const },
                        { ledgerName: "Input SGST", side: "DEBIT" as const, amount: Number((inv.taxAmount - halfTax).toFixed(2)), taxType: "SGST" as const },
                      ]
                    : []),
                  { ledgerName: partyName, side: "CREDIT", amount: inv.total, taxType: "PARTY" },
                ]
              : [
                  { ledgerName: partyName, side: "DEBIT", amount: inv.total, taxType: "PARTY" },
                  { ledgerName: "Sales Account", side: "CREDIT", amount: inv.subtotal, taxType: "TAXABLE" },
                  ...(halfTax > 0
                    ? [
                        { ledgerName: "Output CGST", side: "CREDIT" as const, amount: halfTax, taxType: "CGST" as const },
                        { ledgerName: "Output SGST", side: "CREDIT" as const, amount: Number((inv.taxAmount - halfTax).toFixed(2)), taxType: "SGST" as const },
                      ]
                    : []),
                ];
            await db.tallyVoucher.create({
              data: {
                organizationId: orgId,
                voucherNumber: inv.invoiceNumber,
                voucherType: vType,
                voucherDate: inv.invoiceDate,
                reference: inv.invoiceNumber,
                partyName,
                partyGstin: isPurchase ? inv.vendor?.taxId || null : inv.client?.taxId || null,
                narration: `Synced from CRM ${isPurchase ? "Vendor Bill" : "Sales Invoice"} ${inv.invoiceNumber}`,
                subtotal: inv.subtotal,
                cgstAmount: halfTax,
                sgstAmount: Number((inv.taxAmount - halfTax).toFixed(2)),
                igstAmount: 0,
                cessAmount: 0,
                totalAmount: inv.total,
                entries: JSON.stringify(entries),
                status: "PENDING_APPROVAL",
                sourceType: isPurchase ? "CRM_BILL" : "CRM_INVOICE",
                sourceId: inv.id,
                idempotencyKey: key,
                syncDirection: "CRM_TO_TALLY",
                createdById: user.id,
                createdByName: user.email,
              },
            });
            createdCount++;
          }
        }
      }

      // If TALLY_TO_CRM / MASTER_IMPORT / BIDIRECTIONAL and direct HTTP is enabled, try pulling live TallyPrime XML
      if (
        (input.direction === "TALLY_TO_CRM" ||
          input.direction === "MASTER_IMPORT" ||
          input.direction === "BIDIRECTIONAL") &&
        conn?.isEnabled &&
        mapping
      ) {
        try {
          if (entityType === "ALL" || entityType === "COMPANIES") {
            const det = await TallyConnectorClient.detectCompanies(conn.host, conn.port);
            const saved = await this.upsertDetectedCompanies(orgId, det.companies);
            updatedCount += saved.length;
          }
          if (entityType === "ALL" || entityType === "LEDGERS") {
            const ledgers = await TallyConnectorClient.fetchLedgers(conn.host, conn.port, mapping.tallyCompanyName);
            const r = await this.importLedgers(orgId, ledgers);
            createdCount += r.created;
            updatedCount += r.updated;
          }
          if (entityType === "ALL" || entityType === "LEDGER_GROUPS") {
            const groups = await TallyConnectorClient.fetchMasters(conn.host, conn.port, mapping.tallyCompanyName, "LEDGER_GROUP");
            const r = await this.importMasters(orgId, groups);
            createdCount += r.created;
            updatedCount += r.updated;
          }
          if (entityType === "ALL" || entityType === "STOCK_ITEMS") {
            const items = await TallyConnectorClient.fetchMasters(conn.host, conn.port, mapping.tallyCompanyName, "STOCK_ITEM");
            const r = await this.importMasters(orgId, items);
            createdCount += r.created;
            updatedCount += r.updated;
          }
          if (entityType === "ALL" || entityType === "VOUCHER_TYPES") {
            const vts = await TallyConnectorClient.fetchMasters(conn.host, conn.port, mapping.tallyCompanyName, "VOUCHER_TYPE");
            const r = await this.importMasters(orgId, vts);
            createdCount += r.created;
            updatedCount += r.updated;
          }
          await db.tallyConnection.update({
            where: { id: conn.id },
            data: { lastSuccessfulSyncAt: new Date(), status: "CONNECTED", lastError: null },
          });
        } catch (pullErr) {
          const msg = pullErr instanceof Error ? pullErr.message : String(pullErr);
          errors.push(`Live TallyPrime pull deferred to Windows Connector: ${msg}`);
          await db.tallySyncQueueItem.create({
            data: {
              organizationId: orgId,
              syncJobId: job.id,
              entityType: entityType === "ALL" ? "MASTER" : entityType,
              entityId: mapping.id,
              direction: "TALLY_TO_CRM",
              operation: "UPSERT",
              idempotencyKey: `pull_${job.id}`,
              payload: JSON.stringify({ tallyCompanyName: mapping.tallyCompanyName, entityType }),
              status: "PENDING",
            },
          });
        }
      }

      const finalStatus =
        failedCount > 0 && createdCount + updatedCount === 0
          ? "FAILED"
          : errors.length > 0
          ? "PARTIAL"
          : "COMPLETED";

      const updatedJob = await db.tallySyncJob.update({
        where: { id: job.id },
        data: {
          status: finalStatus,
          totalRecords: createdCount + updatedCount + skippedDuplicates + failedCount,
          processedCount: createdCount + updatedCount,
          createdCount,
          updatedCount,
          skippedDuplicates,
          failedCount,
          errorLog: errors.length > 0 ? errors.join("\n") : null,
          payloadSummary: JSON.stringify({ direction: input.direction, entityType, tallyCompany: mapping?.tallyCompanyName || null }),
          completedAt: new Date(),
        },
      });

      return updatedJob;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return await db.tallySyncJob.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          failedCount: failedCount + 1,
          errorLog: msg,
          completedAt: new Date(),
        },
      });
    }
  },

  async retryFailedQueueItems(orgId: string, queueItemIds?: string[]) {
    const where: any = {
      organizationId: orgId,
      status: { in: ["FAILED", "DEAD_LETTER"] },
    };
    if (queueItemIds && queueItemIds.length > 0) {
      where.id = { in: queueItemIds };
    }
    const items = await db.tallySyncQueueItem.findMany({ where, take: 50 });
    if (items.length === 0) return { retried: 0 };

    const ids = items.map((i) => i.id);
    await db.tallySyncQueueItem.updateMany({
      where: { id: { in: ids }, organizationId: orgId },
      data: { status: "PENDING", nextRetryAt: new Date(), lastError: null },
    });

    const voucherIds = items.filter((i) => i.entityType === "VOUCHER").map((i) => i.entityId);
    if (voucherIds.length > 0) {
      await db.tallyVoucher.updateMany({
        where: { id: { in: voucherIds }, organizationId: orgId },
        data: { status: "QUEUED", lastError: null },
      });
    }

    return { retried: ids.length };
  },
};
