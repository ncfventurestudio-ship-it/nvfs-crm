import { NextRequest } from "next/server";
import { handleIdCardBarcodeRedirect } from "@/lib/id-card-redirect";

export const dynamic = "force-dynamic";

/**
 * Short Public Barcode / QR Scan Redirect Route (`/i/<shareToken>`).
 * Minimizes URL length so QR codes fit cleanly at small physical ID card sizes.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  return handleIdCardBarcodeRedirect(req, token);
}
