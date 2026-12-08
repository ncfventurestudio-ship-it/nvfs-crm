import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { resolveIdCardFileBuffer } from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import path from "path";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { id } = await params;

    const record = await IdCardDriveService.getFileContentById(orgId, id);
    if (!record) {
      return new NextResponse("ID Card not found", { status: 404 });
    }

    const fileBuffer = await resolveIdCardFileBuffer(record);
    if (!fileBuffer) {
      return new NextResponse("ID Card file content not found. Please re-upload this card.", { status: 404 });
    }

    const isDownload = req.nextUrl.searchParams.get("download") === "1";
    const dispositionType = isDownload ? "attachment" : "inline";
    const safeFileName = encodeURIComponent(path.basename(record.fileName || `id-card${record.fileExtension}`));

    const headers: Record<string, string> = {
      "Content-Type": record.mimeType || "application/octet-stream",
      "Content-Disposition": `${dispositionType}; filename="${safeFileName}"; filename*=UTF-8''${safeFileName}`,
      "Content-Length": String(fileBuffer.length),
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    };

    if (record.mimeType === "image/svg+xml") {
      headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }

    return new NextResponse(new Uint8Array(fileBuffer), { status: 200, headers });
  } catch (error: unknown) {
    console.error("[ID Card File GET Error]:", error);
    return new NextResponse("Failed to serve ID card file", { status: 500 });
  }
}
