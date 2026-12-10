import { NextRequest, NextResponse } from "next/server";
import { resolveIdCardFileBuffer } from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { isNareeMysqlConfigured, runWithDbTarget } from "@/lib/db";
import { verifyIdCardViewGrant } from "@/lib/id-card-view-session";
import path from "path";

export const dynamic = "force-dynamic";

/**
 * Serves the original ID card image or PDF inline ONLY during an active
 * 30-second barcode scan session (`?grant=...`). Public downloads are disabled
 * and caching is strictly forbidden (`no-store`).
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

    const grant = req.nextUrl.searchParams.get("grant");
    const verification = verifyIdCardViewGrant(cleanToken, grant);
    if (!verification.valid) {
      const status = verification.reason === "expired" ? 410 : 403;
      const message =
        verification.reason === "expired"
          ? "Viewing session expired after 30 seconds. Please scan the ID card barcode again."
          : "A valid 30-second barcode scan session is required to view this ID card.";
      return new NextResponse(message, {
        status,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
          Pragma: "no-cache",
          Expires: "0",
        },
      });
    }

    let record = await runWithDbTarget(verification.dbTarget, () =>
      IdCardDriveService.getFileByShareToken(cleanToken)
    );
    if (!record && isNareeMysqlConfigured()) {
      const fallbackTarget = verification.dbTarget === "nfvs" ? "naree" : "nfvs";
      record = await runWithDbTarget(fallbackTarget, () =>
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
      return new NextResponse(
        "Original ID card file content not found. Please re-upload this card in the CRM.",
        { status: 404 }
      );
    }

    const safeFileName = encodeURIComponent(
      path.basename(record.fileName || `id-card${record.fileExtension}`)
    );

    const headers: Record<string, string> = {
      "Content-Type": record.mimeType || "application/octet-stream",
      "Content-Disposition": `inline; filename="${safeFileName}"; filename*=UTF-8''${safeFileName}`,
      "Content-Length": String(fileBuffer.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    };

    if (record.mimeType === "image/svg+xml") {
      headers["Content-Security-Policy"] =
        "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }

    return new NextResponse(new Uint8Array(fileBuffer), { status: 200, headers });
  } catch (error: unknown) {
    console.error("[Public ID Card File GET Error]:", error);
    return new NextResponse("Failed to load ID card image", { status: 500 });
  }
}
