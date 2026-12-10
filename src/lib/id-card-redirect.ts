import { NextRequest, NextResponse } from "next/server";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { buildPublicRedirectUrl } from "@/lib/app-url";
import { DbTarget, isNareeMysqlConfigured, runWithDbTarget } from "@/lib/db";
import { createIdCardViewGrant } from "@/lib/id-card-view-session";

/**
 * Shared handler for public barcode / QR scan redirect routes (`/i/<token>` and `/id/<token>`).
 * Redirects immediately to the original uploaded ID card image or PDF stored on the CRM.
 */
export async function handleIdCardBarcodeRedirect(
  req: NextRequest,
  rawToken: string
): Promise<NextResponse> {
  try {
    const cleanToken = (rawToken || "").trim();

    if (!cleanToken || !/^[a-zA-Z0-9_-]{6,64}$/.test(cleanToken)) {
      return new NextResponse(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#070b16;color:#f8fafc;margin:0;"><div style="text-align:center;padding:2rem;border:1px solid #1e3258;border-radius:12px;background:#0c1322;max-width:420px;"><h2 style="margin:0 0 8px;">Invalid ID Card Link</h2><p style="color:#94a3b8;font-size:14px;margin:0;">This barcode link is malformed or invalid.</p></div></body></html>`,
        {
          status: 400,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }
      );
    }

    let recordDb: DbTarget = "nfvs";
    let record = await runWithDbTarget("nfvs", () =>
      IdCardDriveService.getFileByShareToken(cleanToken)
    );
    if (!record && isNareeMysqlConfigured()) {
      const nareeRecord = await runWithDbTarget("naree", () =>
        IdCardDriveService.getFileByShareToken(cleanToken)
      ).catch(() => null);
      if (nareeRecord) {
        record = nareeRecord;
        recordDb = "naree";
      }
    }
    if (!record) {
      return new NextResponse(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#070b16;color:#f8fafc;margin:0;"><div style="text-align:center;padding:2rem;border:1px solid #1e3258;border-radius:12px;background:#0c1322;max-width:420px;"><h2 style="margin:0 0 8px;">ID Card Not Found</h2><p style="color:#94a3b8;font-size:14px;margin:0;">No company ID card matches this barcode.</p></div></body></html>`,
        {
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }
      );
    }

    if (!record.isPublicLinkEnabled) {
      return new NextResponse(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#070b16;color:#f8fafc;margin:0;"><div style="text-align:center;padding:2rem;border:1px solid #7f1d1d;border-radius:12px;background:#0c1322;max-width:420px;"><h2 style="margin:0 0 8px;color:#fca5a5;">ID Card Link Disabled</h2><p style="color:#94a3b8;font-size:14px;margin:0;">This ID card barcode link has been paused or revoked by the administrator.</p></div></body></html>`,
        {
          status: 410,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }
      );
    }

    // Track scan count in the background in the database that owns this card
    const matchedId = record.id;
    void runWithDbTarget(recordDb, () => IdCardDriveService.recordScan(matchedId));

    // Issue a fresh 30-second ephemeral viewing grant; the printed barcode link stays unchanged
    const { grant } = createIdCardViewGrant(cleanToken, recordDb);
    const targetUrl = buildPublicRedirectUrl(
      req,
      `/view-id/${encodeURIComponent(cleanToken)}?grant=${encodeURIComponent(grant)}`
    );
    return NextResponse.redirect(targetUrl, {
      status: 302,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    console.error("[Public ID Barcode Redirect Error]:", error);
    return new NextResponse("Service temporarily unavailable", { status: 500 });
  }
}
