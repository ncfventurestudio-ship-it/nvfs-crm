"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/components/providers/auth-provider";

/**
 * Tracks the active company selected in AccountsHeader so all Tally screens
 * stay strictly aligned with the active company scope.
 */
export function useAccountsCompanyScope() {
  const { activeCompany } = useAuth();
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");

  useEffect(() => {
    const onCompanyChange = (e: Event) => {
      const { companyId } = (e as CustomEvent).detail || {};
      if (companyId && companyId !== "ALL") {
        setSelectedCompanyId(companyId);
      } else {
        setSelectedCompanyId("");
      }
    };
    window.addEventListener("accounts-company-changed", onCompanyChange);
    return () => window.removeEventListener("accounts-company-changed", onCompanyChange);
  }, []);

  const effectiveCompanyId = selectedCompanyId || activeCompany?.id || "";
  const querySuffix = effectiveCompanyId ? `?companyId=${encodeURIComponent(effectiveCompanyId)}` : "";

  return {
    companyId: effectiveCompanyId,
    companyName: activeCompany?.name || "Active Company",
    querySuffix,
  };
}

export function formatInr(value: number | null | undefined): string {
  const num = Number(value || 0);
  return `₹${num.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
