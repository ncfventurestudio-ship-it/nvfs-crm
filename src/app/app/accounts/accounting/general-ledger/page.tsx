"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { LedgerSummaryView } from "@/modules/accounts/components/ledger-summary-view";

function GeneralLedgerInner() {
  const searchParams = useSearchParams();
  const isFixedAssets = searchParams.get("filter") === "fixed-assets";

  return (
    <LedgerSummaryView
      defaultTab={isFixedAssets ? "SUMMARY" : "TRANSACTIONS"}
      defaultGroup={isFixedAssets ? "FIXED_ASSETS" : "ALL"}
    />
  );
}

export default function GeneralLedgerPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-400">Loading Ledger Summary...</div>}>
      <GeneralLedgerInner />
    </Suspense>
  );
}
