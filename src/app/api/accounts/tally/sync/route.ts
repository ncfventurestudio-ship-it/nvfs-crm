import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { sanitizeConnectionForClient, TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, sp.get("companyId"));

    const [connection, jobs, queueItems] = await Promise.all([
      db.tallyConnection.findUnique({ where: { organizationId: orgId } }),
      db.tallySyncJob.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      db.tallySyncQueueItem.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: "desc" },
        take: 60,
      }),
    ]);

    const summary = {
      pendingQueue: queueItems.filter((q) => q.status === "PENDING" || q.status === "PROCESSING").length,
      failedQueue: queueItems.filter((q) => q.status === "FAILED" || q.status === "DEAD_LETTER").length,
      completedJobs: jobs.filter((j) => j.status === "COMPLETED").length,
      failedJobs: jobs.filter((j) => j.status === "FAILED").length,
      totalDuplicatesSkipped: jobs.reduce((s, j) => s + (j.skippedDuplicates || 0), 0),
    };

    return successResponse({
      connection: sanitizeConnectionForClient(connection),
      summary,
      jobs,
      queueItems,
      permissions,
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_POST, body.companyId);

    const job = await TallyService.runSyncJob(orgId, user, {
      direction: body.direction || "BIDIRECTIONAL",
      entityType: body.entityType || "ALL",
      triggerType: body.triggerType || "MANUAL",
    });

    return successResponse(job, 200);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
