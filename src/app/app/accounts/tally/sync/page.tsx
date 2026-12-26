"use client";

import React, { useState, useEffect, useCallback } from "react";
import { RefreshCw, Loader2, AlertTriangle, RotateCcw, ArrowRightLeft, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

export default function TallySyncPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/accounts/tally/sync${querySuffix}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to load sync logs");
      setData(json.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [querySuffix]);

  useEffect(() => {
    load();
  }, [load, companyId]);

  const triggerSync = async (direction: "CRM_TO_TALLY" | "TALLY_TO_CRM" | "BIDIRECTIONAL") => {
    setRunning(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/accounts/tally/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, direction, entityType: "ALL", triggerType: "MANUAL" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Sync trigger failed");
      setMessage(
        `Sync job ${json.data.status}: ${json.data.createdCount} created, ${json.data.updatedCount} updated, ${json.data.skippedDuplicates} duplicate(s) skipped.`
      );
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  const retryFailed = async (queueItemIds?: string[]) => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/accounts/tally/sync/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, queueItemIds }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Retry failed");
      setMessage(`Re-queued ${json.data.retried} failed item(s) for retry.`);
      load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  const canPost = Boolean(data?.permissions?.voucherPost);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tally Synchronization Engine"
        description="Run manual or scheduled Tally↔CRM synchronization, monitor duplicate detection, retry failed queues, and audit sync logs."
        actions={
          canPost ? (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => triggerSync("TALLY_TO_CRM")} disabled={running} className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-200 hover:bg-slate-800">
                Tally → CRM
              </button>
              <button onClick={() => triggerSync("CRM_TO_TALLY")} disabled={running} className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-200 hover:bg-slate-800">
                CRM → Tally
              </button>
              <button onClick={() => triggerSync("BIDIRECTIONAL")} disabled={running} className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5">
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRightLeft className="h-3.5 w-3.5" />}
                <span>Sync Both Ways</span>
              </button>
            </div>
          ) : undefined
        }
      />

      <TallySubnav companyName={companyName} />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">{message}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: "Pending Queue", value: data?.summary?.pendingQueue ?? 0, color: "text-blue-400" },
          { label: "Failed Queue", value: data?.summary?.failedQueue ?? 0, color: "text-red-400" },
          { label: "Completed Jobs", value: data?.summary?.completedJobs ?? 0, color: "text-emerald-400" },
          { label: "Duplicates Skipped", value: data?.summary?.totalDuplicatesSkipped ?? 0, color: "text-amber-400" },
          { label: "Auto-Sync", value: data?.connection?.autoSyncEnabled ? `Every ${data.connection.syncIntervalMinutes}m` : "Manual", color: "text-cyan-400" },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-3.5">
            <div className="text-[10px] font-semibold uppercase text-slate-400">{k.label}</div>
            <div className={cn("mt-1 text-lg font-bold font-mono", k.color)}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Failed / Pending Queue */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <span>Synchronization Queue & Retry</span>
          </div>
          {canPost && (data?.summary?.failedQueue || 0) > 0 && (
            <button
              onClick={() => retryFailed()}
              disabled={running}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1"
            >
              <RotateCcw className="h-3 w-3" /> Retry All Failed
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Entity</th>
                <th className="py-2 px-2">Direction</th>
                <th className="py-2 px-2">Attempts</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 px-2">Last Error</th>
                <th className="py-2 px-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading ? (
                <tr><td colSpan={6} className="py-8 text-center"><Loader2 className="h-5 w-5 animate-spin inline text-blue-500" /></td></tr>
              ) : (data?.queueItems || []).length === 0 ? (
                <tr><td colSpan={6} className="py-6 text-center text-slate-400"><ShieldCheck className="h-4 w-4 inline mr-1 text-emerald-500" />Queue is clear.</td></tr>
              ) : (
                data.queueItems.map((q: any) => (
                  <tr key={q.id}>
                    <td className="py-2 px-3 font-mono text-[11px]">{q.entityType} • {q.entityId.slice(-8)}</td>
                    <td className="py-2 px-2 text-slate-400">{q.direction}</td>
                    <td className="py-2 px-2 font-mono">{q.attemptCount}/{q.maxAttempts}</td>
                    <td className="py-2 px-2">
                      <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", q.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-400" : q.status === "FAILED" || q.status === "DEAD_LETTER" ? "bg-red-500/10 text-red-400" : "bg-blue-500/10 text-blue-400")}>
                        {q.status}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-red-400 text-[11px] truncate max-w-[240px]">{q.lastError || "—"}</td>
                    <td className="py-2 px-2 text-right">
                      {canPost && (q.status === "FAILED" || q.status === "DEAD_LETTER") && (
                        <button onClick={() => retryFailed([q.id])} className="text-amber-400 hover:underline font-semibold">
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sync History Logs */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <RefreshCw className="h-4 w-4 text-blue-400" />
          <span>Synchronization History & Logs</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Started</th>
                <th className="py-2 px-2">Direction</th>
                <th className="py-2 px-2">Entity</th>
                <th className="py-2 px-2">Trigger</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 px-2 text-right">Created / Updated / Dup / Failed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {(data?.jobs || []).length === 0 ? (
                <tr><td colSpan={6} className="py-6 text-center text-slate-400">No synchronization jobs executed yet.</td></tr>
              ) : (
                data.jobs.map((j: any) => (
                  <tr key={j.id}>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-400">{new Date(j.createdAt).toLocaleString("en-IN")}</td>
                    <td className="py-2 px-2 font-semibold">{j.direction}</td>
                    <td className="py-2 px-2">{j.entityType}</td>
                    <td className="py-2 px-2 text-slate-400">{j.triggerType}</td>
                    <td className="py-2 px-2">
                      <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", j.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-400" : j.status === "PARTIAL" ? "bg-amber-500/10 text-amber-400" : j.status === "FAILED" ? "bg-red-500/10 text-red-400" : "bg-blue-500/10 text-blue-400")}>
                        {j.status}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-right font-mono">{j.createdCount} / {j.updatedCount} / {j.skippedDuplicates} / {j.failedCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
