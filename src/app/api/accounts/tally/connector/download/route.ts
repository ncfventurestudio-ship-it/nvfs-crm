import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { buildOneClickConnectorZip } from "@/lib/tally-connector-bundle";
import { errorResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

function resolveCrmBaseUrl(req: NextRequest): string {
  // Always prefer the actual host the user downloaded the connector from (e.g. https://ncfvs.in)
  // so stale env vars (like an old Netlify preview URL) can never break the connector bundle.
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = forwardedHost || req.headers.get("host")?.trim();
  if (hostHeader) {
    const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const isLocal = hostHeader.includes("localhost") || hostHeader.includes("127.0.0.1");
    const proto = forwardedProto || (isLocal ? "http" : "https");
    return `${proto}://${hostHeader}`.replace(/\/$/, "");
  }

  const configured = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "").trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/$/, "");
  }

  return new URL(req.url).origin.replace(/\/$/, "");
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, body.companyId);

    const host = typeof body.host === "string" && body.host.trim() ? body.host.trim() : "http://127.0.0.1";
    const port = Number(body.port) || 9000;
    const backupFolderPath =
      typeof body.backupFolderPath === "string" && body.backupFolderPath.trim()
        ? body.backupFolderPath.trim()
        : "C:\\TallyPrime\\Data\\Backups";
    const backupAutoDetect = body.backupAutoDetect !== false;
    const syncIntervalMinutes = Number(body.syncIntervalMinutes) || 60;

    // Save settings and generate a fresh company-scoped connector token
    const result = await TallyService.upsertConnection(orgId, user, {
      connectorName: body.connectorName,
      host,
      port,
      syncDirection: body.syncDirection,
      autoSyncEnabled: body.autoSyncEnabled,
      syncIntervalMinutes,
      backupFolderPath,
      backupAutoDetect,
      backupRetentionCount: body.backupRetentionCount,
      backupRetentionDays: body.backupRetentionDays,
      generateToken: true,
    });

    if (!result.plainConnectorToken) {
      return errorResponse("Failed to generate connector token", "INTERNAL_ERROR", 500);
    }

    const org = await db.organization.findUnique({
      where: { id: orgId },
      select: { name: true, code: true },
    });

    const companyCode = (org?.code || "COMPANY").replace(/[^A-Za-z0-9_-]/g, "");
    const companyName = org?.name || companyCode;
    const crmBaseUrl = resolveCrmBaseUrl(req);
    const tallyUrl = `${host.replace(/\/$/, "")}:${port}`;

    const zipBytes = buildOneClickConnectorZip({
      crmBaseUrl,
      connectorToken: result.plainConnectorToken,
      companyName,
      companyCode,
      tallyUrl,
      backupFolderPath,
      backupAutoDetect,
      pollIntervalSeconds: Math.min(300, Math.max(30, syncIntervalMinutes >= 5 ? 60 : 60)),
    });

    const filename = `NFVS-Tally-Connector-${companyCode}.zip`;
    return new NextResponse(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
