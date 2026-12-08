"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  Database,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  ArrowRightLeft,
  Clock,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  CloudUpload,
  RotateCcw,
} from "lucide-react";

interface ProbeResult {
  engine: "mysql" | "supabase";
  configured: boolean;
  healthy: boolean;
  schemaReady: boolean;
  status: string;
  latencyMs: number | null;
  organizationCount: number | null;
  userCount: number | null;
  error: string | null;
}

interface SyncSummary {
  id: string;
  direction: "mysql_to_supabase" | "supabase_to_mysql";
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  tablesSynced: number;
  rowsSynced: number;
  errors: string[];
}

interface ResiliencePayload {
  mysql: ProbeResult;
  supabase: ProbeResult;
  activePrimary: "mysql" | "supabase";
  state: {
    activePrimary: "mysql" | "supabase";
    failoverTriggeredAt: string | null;
    failoverReason: string | null;
    lastSyncAt: string | null;
    lastSyncStatus: string | null;
    lastSyncSummary: SyncSummary | null;
    syncHistory: SyncSummary[];
    syncIntervalHours: number;
  };
}

export function DatabaseResilienceView() {
  const { isSuperAdmin } = useAuth();
  const [data, setData] = useState<ResiliencePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    action: "switch_primary" | "restore_to_mysql";
    target?: "mysql" | "supabase";
    title: string;
    body: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/super-admin/database");
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error?.message || "Failed to load database status");
      }
      setData(json.data);
    } catch (err: unknown) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Unable to fetch database status",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin) return;
    let active = true;
    fetch("/api/super-admin/database")
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (!json?.success) {
          throw new Error(json?.error?.message || "Failed to load database status");
        }
        setData(json.data);
      })
      .catch((err: unknown) => {
        if (active) {
          setMessage({
            type: "error",
            text: err instanceof Error ? err.message : "Unable to fetch database status",
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin]);

  const runAction = async (payload: Record<string, unknown>, label: string) => {
    try {
      setBusyAction(label);
      setMessage(null);
      const res = await fetch("/api/super-admin/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error?.message || "Operation failed");
      }
      setData(json.data);
      setMessage({ type: "success", text: `${label} completed.` });
    } catch (err: unknown) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Operation failed",
      });
    } finally {
      setBusyAction(null);
      setConfirmAction(null);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="py-24 text-center max-w-md mx-auto space-y-2">
        <AlertTriangle className="h-10 w-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Super Admin Required</h2>
        <p className="text-xs text-slate-500">Only Super Administrators can inspect or manage database failover.</p>
      </div>
    );
  }

  const nextSyncText = (() => {
    if (!data?.state?.lastSyncAt) return "Runs automatically 30s after startup, then every 4 hours";
    const nextMs = new Date(data.state.lastSyncAt).getTime() + (data.state.syncIntervalHours || 4) * 3600 * 1000;
    return new Date(nextMs).toLocaleString();
  })();

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link
              href="/app/super-admin"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <Badge variant="gold" size="sm">
              4-Hour Sync &amp; Auto-Failover
            </Badge>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Dual-Database Backup &amp; Failover Console
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-3xl">
            Hostinger MySQL serves as primary storage while all CRM data is automatically mirrored to Supabase PostgreSQL every 4 hours. If Hostinger MySQL is corrupted, wiped, or unreachable, Supabase automatically becomes the primary database.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadStatus()}
            isLoading={loading}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
          </Button>
          <Button
            variant="primary"
            size="sm"
            isLoading={busyAction === "Backup Now"}
            disabled={!data?.mysql?.healthy || !data?.supabase?.healthy || data?.activePrimary === "supabase"}
            onClick={() => void runAction({ action: "backup_now" }, "Backup Now")}
          >
            <CloudUpload className="h-3.5 w-3.5" /> Backup Now (MySQL → Supabase)
          </Button>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            message.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Failover Banner */}
      {data?.activePrimary === "supabase" && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-amber-700 dark:text-amber-300">
                Failover Active — Supabase PostgreSQL is currently Primary
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Triggered at {data.state.failoverTriggeredAt ? new Date(data.state.failoverTriggeredAt).toLocaleString() : "N/A"}:{" "}
                {data.state.failoverReason || "Hostinger MySQL unavailable"}
              </p>
            </div>
          </div>
          {data.mysql.healthy && (
            <Button
              variant="gold"
              size="sm"
              isLoading={busyAction === "Restore Hostinger"}
              onClick={() =>
                setConfirmAction({
                  action: "restore_to_mysql",
                  title: "Sync Supabase → Hostinger & Restore MySQL Primary?",
                  body: "This will first copy all latest records written to Supabase during the outage back into Hostinger MySQL, then switch the primary database back to Hostinger MySQL.",
                })
              }
            >
              <RotateCcw className="h-3.5 w-3.5" /> Sync &amp; Restore Hostinger Primary
            </Button>
          )}
        </div>
      )}

      {/* Database Cards */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[
            {
              title: "Database 1: Hostinger MySQL",
              subtitle: "Default Primary Database (DATABASE_URL)",
              probe: data.mysql,
              isActive: data.activePrimary === "mysql",
              engine: "mysql" as const,
            },
            {
              title: "Database 2: Supabase PostgreSQL",
              subtitle: "4-Hour Mirror & Automatic Failover (SUPABASE_DATABASE_URL)",
              probe: data.supabase,
              isActive: data.activePrimary === "supabase",
              engine: "supabase" as const,
            },
          ].map((card) => (
            <div
              key={card.engine}
              className={`rounded-xl border p-5 space-y-4 ${
                card.isActive
                  ? "border-blue-500/40 bg-blue-500/5 dark:bg-[#0c1528]"
                  : "border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1322]"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-600/15 text-blue-500 border border-blue-500/30">
                    <Database className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{card.title}</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{card.subtitle}</p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {card.isActive && (
                    <Badge variant="info" size="sm" className="gap-1">
                      <ShieldCheck className="h-3 w-3" /> Active Primary
                    </Badge>
                  )}
                  <Badge variant={card.probe.healthy ? "success" : "danger"} size="sm" className="gap-1">
                    {card.probe.healthy ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" /> {card.probe.status}
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3 w-3" /> {card.probe.status}
                      </>
                    )}
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs pt-1">
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-2.5 bg-slate-50/60 dark:bg-slate-900/50">
                  <span className="text-[10px] text-slate-400 block">Latency</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                    {card.probe.latencyMs !== null ? `${card.probe.latencyMs} ms` : "—"}
                  </span>
                </div>
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-2.5 bg-slate-50/60 dark:bg-slate-900/50">
                  <span className="text-[10px] text-slate-400 block">Companies</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                    {card.probe.organizationCount ?? "—"}
                  </span>
                </div>
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-2.5 bg-slate-50/60 dark:bg-slate-900/50">
                  <span className="text-[10px] text-slate-400 block">Users</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                    {card.probe.userCount ?? "—"}
                  </span>
                </div>
              </div>

              {card.probe.error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-600 dark:text-rose-300 font-mono break-all">
                  {card.probe.error}
                </div>
              )}

              {!card.isActive && card.probe.healthy && card.probe.schemaReady && (
                <div className="pt-1 flex justify-end">
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() =>
                      setConfirmAction({
                        action: "switch_primary",
                        target: card.engine,
                        title: `Switch Primary Database to ${card.engine === "supabase" ? "Supabase" : "Hostinger MySQL"}?`,
                        body:
                          card.engine === "supabase"
                            ? "All CRM reads and writes will immediately route to Supabase PostgreSQL."
                            : "All CRM reads and writes will switch back to Hostinger MySQL (syncing Supabase changes first).",
                      })
                    }
                  >
                    <ArrowRightLeft className="h-3 w-3" /> Make Primary
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Sync Schedule & History */}
      {data && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1322] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-blue-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                4-Hour Automatic Synchronization Schedule
              </h3>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Next scheduled backup: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{nextSyncText}</span>
            </div>
          </div>

          {data.state.syncHistory.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No backup sync runs recorded yet. Configure <code>SUPABASE_DATABASE_URL</code> and click &ldquo;Backup Now&rdquo; or wait for the 4-hour scheduler.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse table-dense">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th>Timestamp</th>
                    <th>Direction</th>
                    <th>Triggered By</th>
                    <th>Status</th>
                    <th>Tables</th>
                    <th>Rows Synced</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {data.state.syncHistory.map((run) => (
                    <tr key={run.id} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td className="font-mono text-xs">{new Date(run.completedAt).toLocaleString()}</td>
                      <td className="text-xs font-medium">
                        {run.direction === "mysql_to_supabase" ? "MySQL → Supabase" : "Supabase → MySQL"}
                      </td>
                      <td className="text-xs text-slate-500">{run.triggeredBy}</td>
                      <td>
                        <Badge
                          variant={run.status === "SUCCESS" ? "success" : run.status === "PARTIAL" ? "warning" : "danger"}
                          size="sm"
                        >
                          {run.status}
                        </Badge>
                      </td>
                      <td className="font-mono text-xs">{run.tablesSynced}</td>
                      <td className="font-mono text-xs">{run.rowsSynced}</td>
                      <td className="font-mono text-xs">{run.durationMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmationDialog
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={async () => {
          if (!confirmAction) return;
          if (confirmAction.action === "restore_to_mysql") {
            await runAction({ action: "restore_to_mysql" }, "Restore Hostinger");
          } else if (confirmAction.target) {
            await runAction(
              { action: "switch_primary", target: confirmAction.target, syncFirst: true },
              `Switch Primary to ${confirmAction.target}`
            );
          }
        }}
        title={confirmAction?.title || "Confirm Database Action"}
        message={confirmAction?.body || ""}
        confirmLabel="Proceed"
        variant="warning"
      />
    </div>
  );
}
