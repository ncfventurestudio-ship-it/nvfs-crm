import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyInvoiceService } from "@/services/tally/tally-invoice.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, sp.get("companyId"));
    const invoiceType = sp.get("invoiceType");
    const status = sp.get("status");

    const where: any = { organizationId: orgId };
    if (invoiceType && invoiceType !== "ALL") where.invoiceType = invoiceType;
    if (status && status !== "ALL") where.extractionStatus = status;

    const [invoices, ledgers] = await Promise.all([
      db.tallyInvoiceImport.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      db.tallyLedger.findMany({
        where: { organizationId: orgId },
        select: { id: true, name: true, parentGroup: true, accountId: true },
        orderBy: { name: "asc" },
      }),
    ]);

    return successResponse({ invoices, ledgers, permissions });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const companyId = formData.get("companyId")?.toString() || undefined;
    const invoiceTypeRaw = (formData.get("invoiceType")?.toString() || "PURCHASE").toUpperCase();
    if (invoiceTypeRaw !== "PURCHASE" && invoiceTypeRaw !== "SALES") {
      return errorResponse("invoiceType must be PURCHASE or SALES", "BAD_REQUEST", 400);
    }

    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.INVOICE_UPLOAD, companyId);

    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return errorResponse("Invoice file (PDF, JPG, PNG, XLSX, or CSV) is required", "BAD_REQUEST", 400);
    }

    const arrayBuf = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);

    const record = await TallyInvoiceService.uploadAndExtract(orgId, user, {
      invoiceType: invoiceTypeRaw,
      fileName: file.name,
      mimeType: file.type,
      buffer,
    });

    return successResponse(record, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
