import { NextRequest, NextResponse } from "next/server";
import { resolveSafeIdCardPath } from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import fs from "fs/promises";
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

    const record = await IdCardDriveService.getFileByShareToken(cleanToken);
    if (!record) {
      return new NextResponse("ID card not found", { status: 404 });
    }

    if (!record.isPublicLinkEnabled) {
      return new NextResponse("This ID card link has been disabled by an administrator.", {
        status: 410,
      });
    }

    const safeFilePath = resolveSafeIdCardPath(record.storagePath, record.organizationId);
    if (!safeFilePath) {
      return new NextResponse("Invalid storage path", { status: 400 });
    }

    const fileBuffer = await fs.readFile(safeFilePath);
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

    return new NextResponse(fileBuffer, { status: 200, headers });
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === "ENOENT") {
      return new NextResponse("Original ID card file not found on disk", { status: 404 });
    }
    console.error("[Public ID Card File GET Error]:", error);
    return new NextResponse("Failed to load ID card image", { status: 500 });
  }
}
