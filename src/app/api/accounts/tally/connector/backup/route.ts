import { NextRequest } from "next/server";
import { runWithDbTarget } from "@/lib/db";
import { authenticateConnectorRequest, getTallyErrorStatus } from "@/lib/tally-auth";
import { TallyBackupService } from "@/services/tally/tally-backup.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

/**
 * POST /api/accounts/tally/connector/backup
 * Windows connector automatically uploads detected TallyPrime backup files with SHA-256 checksum verification.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateConnectorRequest(req);
    const formData = await req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return errorResponse("Backup file is required", "BAD_REQUEST", 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    return await runWithDbTarget(auth.dbTarget, async () => {
      const created = await TallyBackupService.storeBackup(
        auth.organizationId,
        { id: "windows_connector", email: "tally-connector@system" },
        {
          fileName: file.name,
          buffer,
          originalPath: formData.get("originalPath")?.toString() || null,
          tallyCompanyName: formData.get("tallyCompanyName")?.toString() || null,
          expectedSha256: formData.get("sha256Hash")?.toString() || null,
          notes: formData.get("notes")?.toString() || "Auto-detected by TallyPrime Windows Connector",
          source: "AUTO_CONNECTOR",
        }
      );
      return successResponse(created, 201);
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
