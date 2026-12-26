"use client";

import React, { Suspense } from "react";
import { LedgerSummaryView } from "@/modules/accounts/components/ledger-summary-view";

export default function AccountingTrialBalancePage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-400">Loading Ledger Summary...</div>}>
      <LedgerSummaryView defaultTab="SUMMARY" />
    </Suspense>
  );
}
