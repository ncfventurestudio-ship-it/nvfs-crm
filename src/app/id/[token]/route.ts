import { NextRequest } from "next/server";
import { handleIdCardBarcodeRedirect } from "@/lib/id-card-redirect";

export const dynamic = "force-dynamic";

/**
 * Legacy Public Barcode / QR Scan Redirect Route (`/id/<shareToken>`).
 * Preserved for backward compatibility with previously printed ID cards.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  return handleIdCardBarcodeRedirect(req, token);
}
