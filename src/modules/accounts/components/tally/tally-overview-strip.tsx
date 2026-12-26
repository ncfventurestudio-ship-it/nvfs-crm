"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Plug,
  RefreshCw,
  FileScan,
  FileSpreadsheet,
  HardDriveDownload,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ChevronRight,
  Clock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAccountsCompanyScope } from "./use-accounts-company-scope";

interface TallyOverviewPayload {
  connection: {
    status: string;
    connectorOnline: boolean;
    lastSuccessfulSyncAt: string | null;
    lastHeartbeatAt: string | null;
  } | null;
  stats: {
    mappedCompanies: number;
    pendingVouchers: number;
    failedVouchers: number;
    syncedVouchers: number;
    invoicesProcessing: number;
    invoicesNeedsReview: number;
    invoicesApproved: number;
    failedQueueCount: number;
    failedBackups: number;
  };
  latestBackup: {
    id: string;
    versionNumber: number;
    fileName: string;
    status: string;
    isVerified: boolean;
    isProtected: boolean;
    backupDate: string;
  } | null;
  alerts: Array<{ severity: string; code: string; message: string; href: string }>;
}

export function TallyOverviewStrip() {
  const { companyId, querySuffix } = useAccountsCompanyScope();
  const [overview, setOverview] = useState<TallyOverviewPayload | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounts/tally/overview${querySuffix}`);
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) return;
      const json = await res.json();
      if (json.success) {
        setOverview(json.data);
        setForbidden(false);
      }
    } catch {
      // Non-blocking widget inside Accounts Overview
    }
  }, [querySuffix]);

  useEffect(() => {
    load();
  }, [load, companyId]);

  if (forbidden) return null;

  const connStatus = overview?.connection?.status || "DISCONNECTED";
  const isConnected = connStatus === "CONNECTED";
  const hasSyncErrors = (overview?.stats.failedQueueCount || 0) + (overview?.stats.failedVouchers || 0) > 0;
  const lastSync = overview?.connection?.lastSuccessfulSyncAt
    ? new Date(overview.connection.lastSuccessfulSyncAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })
    : "Never";

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4 shadow-xs space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
            <Plug className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                TallyPrime Automation & Backup Status
              </h3>
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold border",
                  isConnected
                    ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
                    : connStatus === "ERROR"
                    ? "bg-red-500/10 text-red-400 border-red-500/30"
                    : "bg-slate-500/10 text-slate-400 border-slate-500/30"
                )}
              >
                {isConnected ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                {connStatus}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Native TallyPrime XML sync, GST invoice automation, voucher approvals & SHA-256 backup vault
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/accounts/tally/invoices"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <FileScan className="h-3.5 w-3.5 text-blue-500" />
            <span>Upload Invoice</span>
          </Link>
          <Link
            href="/app/accounts/tally"
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5"
          >
            <span>Open Tally Panel</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* 5 Live Status Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <Link
          href="/app/accounts/tally/sync"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 hover:border-blue-500/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-400">
            <Clock className="h-3 w-3 text-blue-400" />
            <span>Last Sync</span>
          </div>
          <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white truncate">{lastSync}</div>
          <div className="text-[10px] text-slate-400">{overview?.stats.mappedCompanies ?? 0} company mapped</div>
        </Link>

        <Link
          href="/app/accounts/tally/vouchers"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 hover:border-blue-500/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-400">
            <FileSpreadsheet className="h-3 w-3 text-amber-400" />
            <span>Pending Vouchers</span>
          </div>
          <div className="mt-1 text-sm font-bold font-mono text-slate-900 dark:text-white">
            {overview?.stats.pendingVouchers ?? 0}
          </div>
          <div className="text-[10px] text-emerald-500">{overview?.stats.syncedVouchers ?? 0} synced</div>
        </Link>

        <Link
          href="/app/accounts/tally/invoices"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 hover:border-blue-500/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-400">
            <FileScan className="h-3 w-3 text-cyan-400" />
            <span>Invoice Automation</span>
          </div>
          <div className="mt-1 text-sm font-bold font-mono text-slate-900 dark:text-white">
            {overview?.stats.invoicesNeedsReview ?? 0} review
          </div>
          <div className="text-[10px] text-slate-400">
            {overview?.stats.invoicesProcessing ?? 0} processing • {overview?.stats.invoicesApproved ?? 0} approved
          </div>
        </Link>

        <Link
          href="/app/accounts/tally/backups"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 hover:border-blue-500/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-400">
            <HardDriveDownload className="h-3 w-3 text-emerald-400" />
            <span>Latest Backup</span>
          </div>
          <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white truncate">
            {overview?.latestBackup ? `v${overview.latestBackup.versionNumber} • ${overview.latestBackup.status}` : "No Backup"}
          </div>
          <div className="text-[10px] text-emerald-500">
            {overview?.latestBackup?.isVerified ? "SHA-256 Verified" : "Upload required"}
          </div>
        </Link>

        <Link
          href="/app/accounts/tally/sync"
          className={cn(
            "rounded-lg border p-2.5 transition-colors",
            hasSyncErrors
              ? "border-red-500/40 bg-red-500/10"
              : "border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-blue-500/40"
          )}
        >
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-400">
            {hasSyncErrors ? (
              <AlertTriangle className="h-3 w-3 text-red-400" />
            ) : (
              <RefreshCw className="h-3 w-3 text-emerald-400" />
            )}
            <span>Sync Alerts</span>
          </div>
          <div className={cn("mt-1 text-sm font-bold font-mono", hasSyncErrors ? "text-red-400" : "text-emerald-500")}>
            {hasSyncErrors
              ? `${(overview?.stats.failedQueueCount || 0) + (overview?.stats.failedVouchers || 0)} Failed`
              : "Healthy"}
          </div>
          <div className="text-[10px] text-slate-400">
            {hasSyncErrors ? "Click to retry queue" : "No sync errors"}
          </div>
        </Link>
      </div>

      {overview?.alerts && overview.alerts.length > 0 && overview.alerts.some((a) => a.severity === "ERROR") && (
        <div className="flex flex-wrap gap-2 pt-1">
          {overview.alerts
            .filter((a) => a.severity === "ERROR")
            .slice(0, 3)
            .map((alert) => (
              <Link
                key={alert.code}
                href={alert.href}
                className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-md bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>{alert.message}</span>
              </Link>
            ))}
        </div>
      )}
    </div>
  );
}
