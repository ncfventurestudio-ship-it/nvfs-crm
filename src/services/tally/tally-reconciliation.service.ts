import { db } from "@/lib/db";

export interface ReconMismatchItem {
  category: "SALES" | "PURCHASE" | "GST" | "MISSING_IN_TALLY" | "MISSING_IN_CRM" | "LEDGER";
  reference: string;
  partyName: string;
  crmAmount: number;
  tallyAmount: number;
  crmTax: number;
  tallyTax: number;
  difference: number;
  taxDifference: number;
  status: "MATCHED" | "AMOUNT_MISMATCH" | "GST_MISMATCH" | "MISSING_IN_TALLY" | "MISSING_IN_CRM";
  notes: string;
}

export const TallyReconciliationService = {
  /**
   * Computes real GST compliance & reconciliation comparing CRM Invoices/Bills/Accounts
   * against synced TallyVouchers & TallyLedgers strictly within the active company.
   */
  async computeReconciliation(orgId: string) {
    const [crmInvoices, tallyVouchers, crmAccounts, tallyLedgers] = await Promise.all([
      db.invoice.findMany({
        where: { organizationId: orgId, status: { not: "VOID" } },
        include: {
          client: { select: { name: true, taxId: true } },
          vendor: { select: { displayName: true, taxId: true } },
        },
        orderBy: { invoiceDate: "desc" },
      }),
      db.tallyVoucher.findMany({
        where: { organizationId: orgId, status: { not: "REJECTED" } },
        orderBy: { voucherDate: "desc" },
      }),
      db.account.findMany({
        where: { organizationId: orgId },
      }),
      db.tallyLedger.findMany({
        where: { organizationId: orgId },
      }),
    ]);

    const salesCrm = crmInvoices.filter((i) => i.invoiceType !== "VENDOR_PURCHASE");
    const purchaseCrm = crmInvoices.filter((i) => i.invoiceType === "VENDOR_PURCHASE");
    const salesTally = tallyVouchers.filter((v) => v.voucherType === "SALES");
    const purchaseTally = tallyVouchers.filter((v) => v.voucherType === "PURCHASE");

    const buildComparison = (
      category: "SALES" | "PURCHASE",
      crmList: typeof crmInvoices,
      tallyList: typeof tallyVouchers
    ) => {
      const items: ReconMismatchItem[] = [];
      const matchedTallyIds = new Set<string>();
      const tallyByRef = new Map(tallyList.map((v) => [(v.reference || v.voucherNumber).trim().toUpperCase(), v]));

      for (const inv of crmList) {
        const refKey = inv.invoiceNumber.trim().toUpperCase();
        const partyName =
          category === "PURCHASE"
            ? inv.vendor?.displayName || "Vendor"
            : inv.client?.name || "Customer";
        const match = tallyByRef.get(refKey);
        if (!match) {
          items.push({
            category,
            reference: inv.invoiceNumber,
            partyName,
            crmAmount: Number(inv.total.toFixed(2)),
            tallyAmount: 0,
            crmTax: Number(inv.taxAmount.toFixed(2)),
            tallyTax: 0,
            difference: Number(inv.total.toFixed(2)),
            taxDifference: Number(inv.taxAmount.toFixed(2)),
            status: "MISSING_IN_TALLY",
            notes: `CRM ${category === "SALES" ? "invoice" : "bill"} not yet synced/imported in TallyPrime vouchers.`,
          });
          continue;
        }
        matchedTallyIds.add(match.id);
        const tallyTax = Number((match.cgstAmount + match.sgstAmount + match.igstAmount + match.cessAmount).toFixed(2));
        const amtDiff = Number((inv.total - match.totalAmount).toFixed(2));
        const taxDiff = Number((inv.taxAmount - tallyTax).toFixed(2));

        let status: ReconMismatchItem["status"] = "MATCHED";
        let notes = "Invoice total and GST tax match.";
        if (Math.abs(taxDiff) > 1) {
          status = "GST_MISMATCH";
          notes = `GST tax variance of ₹${taxDiff.toFixed(2)} detected.`;
        } else if (Math.abs(amtDiff) > 1) {
          status = "AMOUNT_MISMATCH";
          notes = `Invoice total variance of ₹${amtDiff.toFixed(2)} detected.`;
        }

        items.push({
          category,
          reference: inv.invoiceNumber,
          partyName,
          crmAmount: Number(inv.total.toFixed(2)),
          tallyAmount: Number(match.totalAmount.toFixed(2)),
          crmTax: Number(inv.taxAmount.toFixed(2)),
          tallyTax,
          difference: amtDiff,
          taxDifference: taxDiff,
          status,
          notes,
        });
      }

      for (const v of tallyList) {
        if (matchedTallyIds.has(v.id)) continue;
        const tallyTax = Number((v.cgstAmount + v.sgstAmount + v.igstAmount + v.cessAmount).toFixed(2));
        items.push({
          category,
          reference: v.voucherNumber,
          partyName: v.partyName || "Tally Party",
          crmAmount: 0,
          tallyAmount: Number(v.totalAmount.toFixed(2)),
          crmTax: 0,
          tallyTax,
          difference: Number((-v.totalAmount).toFixed(2)),
          taxDifference: Number((-tallyTax).toFixed(2)),
          status: "MISSING_IN_CRM",
          notes: "Tally voucher exists without a matching CRM invoice/bill.",
        });
      }

      return items;
    };

    const salesItems = buildComparison("SALES", salesCrm, salesTally);
    const purchaseItems = buildComparison("PURCHASE", purchaseCrm, purchaseTally);

    // Ledger Reconciliation (mapped CRM Account vs Tally Ledger closing balance)
    const ledgerReconciliation = tallyLedgers.map((l) => {
      const crmAcc = l.accountId ? crmAccounts.find((a) => a.id === l.accountId) : undefined;
      const crmBal = crmAcc ? Number(Math.abs(crmAcc.balance || 0).toFixed(2)) : null;
      const tallyBal = Number(Math.abs(l.closingBalance || 0).toFixed(2));
      const diff = crmBal === null ? null : Number((crmBal - tallyBal).toFixed(2));
      return {
        id: l.id,
        ledgerName: l.name,
        parentGroup: l.parentGroup,
        groupCategory: l.groupCategory,
        mappedAccountName: crmAcc ? `${crmAcc.code} — ${crmAcc.name}` : null,
        crmBalance: crmBal,
        tallyBalance: tallyBal,
        balanceType: l.balanceType,
        difference: diff,
        status: crmAcc === undefined ? "UNMAPPED" : Math.abs(diff || 0) <= 1 ? "RECONCILED" : "VARIANCE",
      };
    });

    // GST Summary (GSTR-1 Output, GSTR-2B/Purchase ITC, Net GSTR-3B)
    const outputTaxCrm = salesCrm.reduce((s, i) => s + (i.taxAmount || 0), 0);
    const inputTaxCrm = purchaseCrm.reduce((s, i) => s + (i.taxAmount || 0), 0);
    const outputTaxTally = salesTally.reduce((s, v) => s + v.cgstAmount + v.sgstAmount + v.igstAmount + v.cessAmount, 0);
    const inputTaxTally = purchaseTally.reduce((s, v) => s + v.cgstAmount + v.sgstAmount + v.igstAmount + v.cessAmount, 0);

    const allRecon = [...salesItems, ...purchaseItems];

    return {
      gstSummary: {
        gstr1OutputTaxCrm: Number(outputTaxCrm.toFixed(2)),
        gstr1OutputTaxTally: Number(outputTaxTally.toFixed(2)),
        gstr2InputItcCrm: Number(inputTaxCrm.toFixed(2)),
        gstr2InputItcTally: Number(inputTaxTally.toFixed(2)),
        netPayableCrm: Number((outputTaxCrm - inputTaxCrm).toFixed(2)),
        netPayableTally: Number((outputTaxTally - inputTaxTally).toFixed(2)),
        outputGstVariance: Number((outputTaxCrm - outputTaxTally).toFixed(2)),
        inputItcVariance: Number((inputTaxCrm - inputTaxTally).toFixed(2)),
      },
      counts: {
        totalSalesCompared: salesItems.length,
        totalPurchasesCompared: purchaseItems.length,
        matched: allRecon.filter((x) => x.status === "MATCHED").length,
        amountMismatches: allRecon.filter((x) => x.status === "AMOUNT_MISMATCH").length,
        gstMismatches: allRecon.filter((x) => x.status === "GST_MISMATCH").length,
        missingInTally: allRecon.filter((x) => x.status === "MISSING_IN_TALLY").length,
        missingInCrm: allRecon.filter((x) => x.status === "MISSING_IN_CRM").length,
        unmappedLedgers: ledgerReconciliation.filter((l) => l.status === "UNMAPPED").length,
        ledgerVariances: ledgerReconciliation.filter((l) => l.status === "VARIANCE").length,
      },
      salesReconciliation: salesItems,
      purchaseReconciliation: purchaseItems,
      gstMismatches: allRecon.filter((x) => x.status === "GST_MISMATCH"),
      missingInvoices: allRecon.filter((x) => x.status === "MISSING_IN_TALLY" || x.status === "MISSING_IN_CRM"),
      ledgerReconciliation,
    };
  },
};
