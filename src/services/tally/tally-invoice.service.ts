import { db } from "@/lib/db";
import { AuditService } from "@/services/audit.service";
import { extractInvoiceDocument } from "@/lib/invoice-extractor";
import { saveCompanyFile, TALLY_INVOICE_STORAGE_ROOT, validateInvoiceFile } from "@/lib/tally-storage";
import { TallyVoucherEntryLine } from "@/lib/tally-xml";
import { TallyService } from "./tally.service";
import { AuthenticatedUser } from "@/types";

export interface SuggestedLedgerMapping {
  role: "PARTY" | "TAXABLE" | "CGST" | "SGST" | "IGST" | "CESS";
  ledgerName: string;
  accountId?: string | null;
  side: "DEBIT" | "CREDIT";
  amount: number;
}

export async function buildSuggestedLedgerMappings(
  orgId: string,
  invoiceType: "PURCHASE" | "SALES",
  amounts: {
    partyName?: string | null;
    subtotal: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    cessAmount: number;
    totalAmount: number;
  }
): Promise<SuggestedLedgerMapping[]> {
  const ledgers = await db.tallyLedger.findMany({
    where: { organizationId: orgId },
    select: { name: true, accountId: true, parentGroup: true, groupCategory: true },
  });

  const findLedger = (keywords: string[], fallback: string) => {
    const found = ledgers.find((l) =>
      keywords.some((kw) => l.name.toLowerCase().includes(kw) || l.parentGroup.toLowerCase().includes(kw))
    );
    return found ? { name: found.name, accountId: found.accountId } : { name: fallback, accountId: null };
  };

  const partyMatch = amounts.partyName
    ? ledgers.find((l) => l.name.toLowerCase() === amounts.partyName!.trim().toLowerCase())
    : undefined;
  const partyName = partyMatch?.name || amounts.partyName?.trim() || (invoiceType === "PURCHASE" ? "Sundry Creditors" : "Sundry Debtors");

  const isPurchase = invoiceType === "PURCHASE";
  const mappings: SuggestedLedgerMapping[] = [];

  if (amounts.subtotal > 0) {
    const taxAcc = isPurchase
      ? findLedger(["purchase"], "Purchase Account")
      : findLedger(["sales", "revenue"], "Sales Account");
    mappings.push({
      role: "TAXABLE",
      ledgerName: taxAcc.name,
      accountId: taxAcc.accountId,
      side: isPurchase ? "DEBIT" : "CREDIT",
      amount: Number(amounts.subtotal.toFixed(2)),
    });
  }

  if (amounts.cgstAmount > 0) {
    const cgst = findLedger(isPurchase ? ["input cgst", "cgst"] : ["output cgst", "cgst"], isPurchase ? "Input CGST" : "Output CGST");
    mappings.push({
      role: "CGST",
      ledgerName: cgst.name,
      accountId: cgst.accountId,
      side: isPurchase ? "DEBIT" : "CREDIT",
      amount: Number(amounts.cgstAmount.toFixed(2)),
    });
  }

  if (amounts.sgstAmount > 0) {
    const sgst = findLedger(isPurchase ? ["input sgst", "sgst"] : ["output sgst", "sgst"], isPurchase ? "Input SGST" : "Output SGST");
    mappings.push({
      role: "SGST",
      ledgerName: sgst.name,
      accountId: sgst.accountId,
      side: isPurchase ? "DEBIT" : "CREDIT",
      amount: Number(amounts.sgstAmount.toFixed(2)),
    });
  }

  if (amounts.igstAmount > 0) {
    const igst = findLedger(isPurchase ? ["input igst", "igst"] : ["output igst", "igst"], isPurchase ? "Input IGST" : "Output IGST");
    mappings.push({
      role: "IGST",
      ledgerName: igst.name,
      accountId: igst.accountId,
      side: isPurchase ? "DEBIT" : "CREDIT",
      amount: Number(amounts.igstAmount.toFixed(2)),
    });
  }

  if (amounts.cessAmount > 0) {
    const cess = findLedger(["cess"], isPurchase ? "Input GST Cess" : "Output GST Cess");
    mappings.push({
      role: "CESS",
      ledgerName: cess.name,
      accountId: cess.accountId,
      side: isPurchase ? "DEBIT" : "CREDIT",
      amount: Number(amounts.cessAmount.toFixed(2)),
    });
  }

  const computedTotal =
    amounts.totalAmount > 0
      ? Number(amounts.totalAmount.toFixed(2))
      : Number((amounts.subtotal + amounts.cgstAmount + amounts.sgstAmount + amounts.igstAmount + amounts.cessAmount).toFixed(2));

  if (computedTotal > 0) {
    mappings.push({
      role: "PARTY",
      ledgerName: partyName,
      accountId: partyMatch?.accountId || null,
      side: isPurchase ? "CREDIT" : "DEBIT",
      amount: computedTotal,
    });
  }

  return mappings;
}

export const TallyInvoiceService = {
  async uploadAndExtract(
    orgId: string,
    user: AuthenticatedUser,
    input: {
      invoiceType: "PURCHASE" | "SALES";
      fileName: string;
      mimeType: string;
      buffer: Buffer;
    }
  ) {
    const validation = validateInvoiceFile(input.fileName, input.mimeType, input.buffer);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const saved = saveCompanyFile(TALLY_INVOICE_STORAGE_ROOT, orgId, input.fileName, input.buffer);

    // Duplicate detection by file SHA-256 within the same company
    const existingByHash = await db.tallyInvoiceImport.findFirst({
      where: { organizationId: orgId, sha256Hash: saved.sha256Hash },
      select: { id: true, invoiceNumber: true },
    });

    const extracted = await extractInvoiceDocument(
      input.buffer,
      validation.ext,
      validation.safeMime,
      input.fileName
    );

    const existingByInvNo =
      !existingByHash && extracted.invoiceNumber
        ? await db.tallyInvoiceImport.findFirst({
            where: {
              organizationId: orgId,
              invoiceNumber: extracted.invoiceNumber,
              invoiceType: input.invoiceType,
            },
            select: { id: true },
          })
        : null;

    const suggestedMappings = await buildSuggestedLedgerMappings(orgId, input.invoiceType, {
      partyName: extracted.partyName,
      subtotal: extracted.subtotal,
      cgstAmount: extracted.cgstAmount,
      sgstAmount: extracted.sgstAmount,
      igstAmount: extracted.igstAmount,
      cessAmount: extracted.cessAmount,
      totalAmount: extracted.totalAmount,
    });

    const record = await db.tallyInvoiceImport.create({
      data: {
        organizationId: orgId,
        invoiceType: input.invoiceType,
        fileName: input.fileName,
        mimeType: validation.safeMime,
        fileExtension: validation.ext,
        fileSize: input.buffer.length,
        sha256Hash: saved.sha256Hash,
        storagePath: saved.storagePath,
        extractionMethod: extracted.extractionMethod,
        extractionStatus: extracted.extractionStatus,
        confidenceScore: extracted.confidenceScore,
        rawExtractedText: extracted.rawText,
        extractedData: JSON.stringify({
          lineItems: extracted.lineItems,
          warnings: extracted.warnings,
        }),
        partyName: extracted.partyName || null,
        partyGstin: extracted.partyGstin || null,
        invoiceNumber: extracted.invoiceNumber || null,
        invoiceDate: extracted.invoiceDate ? new Date(extracted.invoiceDate) : null,
        placeOfSupply: extracted.placeOfSupply || null,
        subtotal: extracted.subtotal,
        cgstAmount: extracted.cgstAmount,
        sgstAmount: extracted.sgstAmount,
        igstAmount: extracted.igstAmount,
        cessAmount: extracted.cessAmount,
        totalAmount: extracted.totalAmount,
        suggestedLedgerMappings: JSON.stringify(suggestedMappings),
        duplicateOfId: existingByHash?.id || existingByInvNo?.id || null,
        uploadedById: user.id,
        uploadedByName: user.email,
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_INVOICE_UPLOADED",
      entity: "TallyInvoiceImport",
      entityId: record.id,
      metadata: {
        invoiceType: input.invoiceType,
        fileName: input.fileName,
        extractionMethod: extracted.extractionMethod,
        extractionStatus: extracted.extractionStatus,
        duplicateOfId: record.duplicateOfId,
      },
    });

    return record;
  },

  async updateInvoiceReview(
    orgId: string,
    invoiceId: string,
    user: AuthenticatedUser,
    input: {
      partyName?: string;
      partyGstin?: string;
      invoiceNumber?: string;
      invoiceDate?: string;
      placeOfSupply?: string;
      subtotal?: number;
      cgstAmount?: number;
      sgstAmount?: number;
      igstAmount?: number;
      cessAmount?: number;
      totalAmount?: number;
      verifiedLedgerMappings?: SuggestedLedgerMapping[];
      extractionStatus?: "NEEDS_REVIEW" | "EXTRACTED" | "REJECTED";
    }
  ) {
    const existing = await db.tallyInvoiceImport.findFirst({
      where: { id: invoiceId, organizationId: orgId },
    });
    if (!existing) throw new Error("Imported invoice not found in active company.");

    const subtotal = input.subtotal !== undefined ? Number(input.subtotal) : existing.subtotal;
    const cgstAmount = input.cgstAmount !== undefined ? Number(input.cgstAmount) : existing.cgstAmount;
    const sgstAmount = input.sgstAmount !== undefined ? Number(input.sgstAmount) : existing.sgstAmount;
    const igstAmount = input.igstAmount !== undefined ? Number(input.igstAmount) : existing.igstAmount;
    const cessAmount = input.cessAmount !== undefined ? Number(input.cessAmount) : existing.cessAmount;
    const totalAmount =
      input.totalAmount !== undefined
        ? Number(input.totalAmount)
        : Number((subtotal + cgstAmount + sgstAmount + igstAmount + cessAmount).toFixed(2));

    const updated = await db.tallyInvoiceImport.update({
      where: { id: existing.id },
      data: {
        partyName: input.partyName !== undefined ? input.partyName.trim() || null : existing.partyName,
        partyGstin: input.partyGstin !== undefined ? input.partyGstin.trim().toUpperCase() || null : existing.partyGstin,
        invoiceNumber: input.invoiceNumber !== undefined ? input.invoiceNumber.trim() || null : existing.invoiceNumber,
        invoiceDate: input.invoiceDate ? new Date(input.invoiceDate) : existing.invoiceDate,
        placeOfSupply: input.placeOfSupply !== undefined ? input.placeOfSupply.trim() || null : existing.placeOfSupply,
        subtotal,
        cgstAmount,
        sgstAmount,
        igstAmount,
        cessAmount,
        totalAmount,
        verifiedLedgerMappings: input.verifiedLedgerMappings
          ? JSON.stringify(input.verifiedLedgerMappings)
          : existing.verifiedLedgerMappings,
        extractionStatus: input.extractionStatus || (existing.extractionStatus === "POSTED" ? "POSTED" : "NEEDS_REVIEW"),
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_INVOICE_UPDATED",
      entity: "TallyInvoiceImport",
      entityId: updated.id,
    });

    return updated;
  },

  /**
   * Generates a verified draft Tally voucher from an imported invoice after verification.
   */
  async approveAndGenerateVoucher(orgId: string, invoiceId: string, user: AuthenticatedUser) {
    const inv = await db.tallyInvoiceImport.findFirst({
      where: { id: invoiceId, organizationId: orgId },
    });
    if (!inv) throw new Error("Imported invoice not found in active company.");
    if (inv.generatedVoucherId) {
      throw new Error(`A voucher (${inv.generatedVoucherId}) has already been generated for this invoice.`);
    }
    if (!inv.invoiceNumber || inv.totalAmount <= 0) {
      throw new Error("Invoice number and positive total amount are required before generating a voucher.");
    }

    let mappings: SuggestedLedgerMapping[] = [];
    const rawMap = inv.verifiedLedgerMappings || inv.suggestedLedgerMappings;
    if (rawMap) {
      try {
        mappings = JSON.parse(rawMap);
      } catch {
        mappings = [];
      }
    }
    if (mappings.length < 2) {
      mappings = await buildSuggestedLedgerMappings(orgId, inv.invoiceType as "PURCHASE" | "SALES", {
        partyName: inv.partyName,
        subtotal: inv.subtotal,
        cgstAmount: inv.cgstAmount,
        sgstAmount: inv.sgstAmount,
        igstAmount: inv.igstAmount,
        cessAmount: inv.cessAmount,
        totalAmount: inv.totalAmount,
      });
    }

    const entries: TallyVoucherEntryLine[] = mappings
      .filter((m) => Number(m.amount) > 0)
      .map((m) => ({
        ledgerName: m.ledgerName,
        accountId: m.accountId || null,
        side: m.side,
        amount: Number(m.amount),
        taxType: m.role === "TAXABLE" ? "TAXABLE" : m.role,
      }));

    const voucher = await TallyService.createVoucher(orgId, user, {
      voucherType: inv.invoiceType === "PURCHASE" ? "PURCHASE" : "SALES",
      voucherNumber: inv.invoiceNumber,
      voucherDate: inv.invoiceDate || new Date(),
      reference: inv.invoiceNumber,
      partyName: inv.partyName,
      partyGstin: inv.partyGstin,
      narration: `Auto-generated from verified ${inv.invoiceType} invoice import (${inv.fileName})`,
      subtotal: inv.subtotal,
      cgstAmount: inv.cgstAmount,
      sgstAmount: inv.sgstAmount,
      igstAmount: inv.igstAmount,
      cessAmount: inv.cessAmount,
      entries,
      sourceType: "INVOICE_IMPORT",
      sourceId: inv.id,
      status: "PENDING_APPROVAL",
    });

    const updatedInv = await db.tallyInvoiceImport.update({
      where: { id: inv.id },
      data: {
        extractionStatus: "APPROVED",
        generatedVoucherId: voucher.id,
        approvedById: user.id,
        approvedByName: user.email,
        approvedAt: new Date(),
      },
    });

    return { invoice: updatedInv, voucher };
  },
};
