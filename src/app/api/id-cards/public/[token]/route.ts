import { NextRequest, NextResponse } from "next/server";
import { resolveIdCardFileBuffer } from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { isNareeMysqlConfigured, runWithDbTarget } from "@/lib/db";
import path from "path";

export const dynamic = "force-dynamic";

/**
 * Serves the exact original ID card image or PDF inline for barcode scan redirects.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const cleanToken = (token || "").trim();

    if (!cleanToken || !/^[a-zA-Z0-9_-]{6,64}$/.test(cleanToken)) {
      return new NextResponse("Invalid ID card token", { status: 400 });
    }

    let record = await runWithDbTarget("nfvs", () =>
      IdCardDriveService.getFileByShareToken(cleanToken)
    );
    if (!record && isNareeMysqlConfigured()) {
      record = await runWithDbTarget("naree", () =>
        IdCardDriveService.getFileByShareToken(cleanToken)
      ).catch(() => null);
    }
    if (!record) {
      return new NextResponse("ID card not found", { status: 404 });
    }

    if (!record.isPublicLinkEnabled) {
      return new NextResponse("This ID card link has been disabled by an administrator.", {
        status: 410,
      });
    }

    const fileBuffer = await resolveIdCardFileBuffer(record);
    if (!fileBuffer) {
      return new NextResponse("Original ID card file content not found. Please re-upload this card in the CRM.", {
        status: 404,
      });
    }

    const isDownload = req.nextUrl.searchParams.get("download") === "1";
    const dispositionType = isDownload ? "attachment" : "inline";
    const safeFileName = encodeURIComponent(path.basename(record.fileName || `id-card${record.fileExtension}`));

    const headers: Record<string, string> = {
      "Content-Type": record.mimeType || "application/octet-stream",
      "Content-Disposition": `${dispositionType}; filename="${safeFileName}"; filename*=UTF-8''${safeFileName}`,
      "Content-Length": String(fileBuffer.length),
      "Cache-Control": "private, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    };

    if (record.mimeType === "image/svg+xml") {
      headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }

    return new NextResponse(new Uint8Array(fileBuffer), { status: 200, headers });
  } catch (error: unknown) {
    console.error("[Public ID Card File GET Error]:", error);
    return new NextResponse("Failed to load ID card image", { status: 500 });
  }
}
