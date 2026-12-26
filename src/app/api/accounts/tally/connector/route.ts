import { NextRequest } from "next/server";
import { db, runWithDbTarget } from "@/lib/db";
import { authenticateConnectorRequest, getTallyErrorStatus } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

/**
 * GET /api/accounts/tally/connector
 * Windows connector pulls pending CRM→Tally sync queue items and current backup config.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateConnectorRequest(req);
    return await runWithDbTarget(auth.dbTarget, async () => {
      const [connection, queueItems, mappings] = await Promise.all([
        db.tallyConnection.findUnique({
          where: { id: auth.connectionId },
          select: {
            host: true,
            port: true,
            syncIntervalMinutes: true,
            autoSyncEnabled: true,
            backupFolderPath: true,
            backupAutoDetect: true,
            syncDirection: true,
          },
        }),
        db.tallySyncQueueItem.findMany({
          where: { organizationId: auth.organizationId, status: "PENDING" },
          orderBy: { createdAt: "asc" },
          take: 25,
        }),
        db.tallyCompanyMapping.findMany({
          where: { organizationId: auth.organizationId, isActive: true },
          orderBy: [{ isDefault: "desc" }, { tallyCompanyName: "asc" }],
        }),
      ]);

      return successResponse({
        organizationId: auth.organizationId,
        config: connection,
        mappings,
        queueItems,
      });
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

/**
 * POST /api/accounts/tally/connector
 * Windows connector submits heartbeat, detected companies, imported ledgers/masters, and queue item ACKs.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateConnectorRequest(req);
    const body = await req.json();

    return await runWithDbTarget(auth.dbTarget, async () => {
      const orgId = auth.organizationId;
      const summary: Record<string, unknown> = { ok: true };

      // 1. Heartbeat update
      await db.tallyConnection.update({
        where: { id: auth.connectionId },
        data: {
          connectorId: body.connectorId ? String(body.connectorId).slice(0, 190) : undefined,
          connectorVersion: body.connectorVersion ? String(body.connectorVersion).slice(0, 64) : undefined,
          tallyVersion: body.tallyVersion ? String(body.tallyVersion).slice(0, 64) : undefined,
          lastHeartbeatAt: new Date(),
          lastLatencyMs: typeof body.latencyMs === "number" ? Math.round(body.latencyMs) : undefined,
          status: body.status === "ERROR" ? "ERROR" : "CONNECTED",
          lastError: body.status === "ERROR" ? String(body.error || "Connector reported error") : null,
        },
      });

      // 2. Detected Tally companies
      if (Array.isArray(body.companies) && body.companies.length > 0) {
        const saved = await TallyService.upsertDetectedCompanies(orgId, body.companies);
        summary.companiesSynced = saved.length;
      }

      // 3. Imported Ledgers
      if (Array.isArray(body.ledgers) && body.ledgers.length > 0) {
        summary.ledgers = await TallyService.importLedgers(orgId, body.ledgers);
      }

      // 4. Imported Master items (LEDGER_GROUP, STOCK_ITEM, VOUCHER_TYPE)
      if (Array.isArray(body.masters) && body.masters.length > 0) {
        summary.masters = await TallyService.importMasters(orgId, body.masters);
      }

      // 5. Queue acknowledgements from CRM→Tally push results
      if (Array.isArray(body.acks) && body.acks.length > 0) {
        let acked = 0;
        for (const ack of body.acks) {
          if (!ack?.queueItemId) continue;
          const item = await db.tallySyncQueueItem.findFirst({
            where: { id: String(ack.queueItemId), organizationId: orgId },
          });
          if (!item) continue;

          const success = Boolean(ack.success);
          const nextAttempts = item.attemptCount + 1;
          await db.tallySyncQueueItem.update({
            where: { id: item.id },
            data: {
              status: success ? "COMPLETED" : nextAttempts >= item.maxAttempts ? "DEAD_LETTER" : "FAILED",
              attemptCount: nextAttempts,
              lastError: success ? null : String(ack.error || "TallyPrime rejected entry"),
              processedAt: success ? new Date() : null,
              nextRetryAt: success ? null : new Date(Date.now() + 5 * 60 * 1000),
            },
          });

          if (item.entityType === "VOUCHER") {
            await db.tallyVoucher.updateMany({
              where: { id: item.entityId, organizationId: orgId },
              data: success
                ? {
                    status: "SYNCED",
                    syncedAt: new Date(),
                    tallyGuid: ack.tallyGuid ? String(ack.tallyGuid) : undefined,
                    tallyMasterId: ack.tallyMasterId ? String(ack.tallyMasterId) : undefined,
                    lastError: null,
                  }
                : {
                    status: "FAILED",
                    lastError: String(ack.error || "Failed to import voucher in TallyPrime"),
                  },
            });
          }

          if (item.syncJobId) {
            await db.tallySyncJob.updateMany({
              where: { id: item.syncJobId, organizationId: orgId },
              data: success
                ? { status: "COMPLETED", processedCount: { increment: 1 }, createdCount: { increment: 1 }, completedAt: new Date() }
                : { status: "FAILED", failedCount: { increment: 1 }, errorLog: String(ack.error || "Sync failure"), completedAt: new Date() },
            });
          }
          acked++;
        }
        summary.acked = acked;
        await db.tallyConnection.update({
          where: { id: auth.connectionId },
          data: { lastSuccessfulSyncAt: new Date() },
        });
      }

      return successResponse(summary);
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
