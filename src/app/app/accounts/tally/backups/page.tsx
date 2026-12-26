"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  HardDriveDownload,
  Upload,
  ShieldCheck,
  Lock,
  Loader2,
  Download,
  Trash2,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  FolderUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { formatBytes, useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

const ALLOWED_BACKUP_EXTS = new Set([
  ".tbk",
  ".tsf",
  ".zip",
  ".xml",
  ".500",
  ".900",
  ".1800",
  ".bak",
  ".tar",
  ".gz",
  ".json",
  ".cfg",
  ".sav",
]);

const TALLY_NUMERIC_BACKUP_EXT = /^\.(?:00[1-9]|0[1-9]\d|[1-9]\d{2,3})$/;

const isAllowedTallyBackupExt = (ext: string) =>
  ALLOWED_BACKUP_EXTS.has(ext) || TALLY_NUMERIC_BACKUP_EXT.test(ext);

interface BulkUploadProgress {
  total: number;
  done: number;
  currentFile: string;
  succeeded: number;
  skipped: number;
  failed: Array<{ name: string; error: string }>;
}

export default function TallyBackupManagerPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkUploadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [policy, setPolicy] = useState({
    backupFolderPath: "",
    backupAutoDetect: true,
    backupRetentionCount: 15,
    backupRetentionDays: 90,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/accounts/tally/backups${querySuffix}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to load backups");
      setData(json.data);
      if (json.data.config) {
        setPolicy({
          backupFolderPath: json.data.config.backupFolderPath || "",
          backupAutoDetect: json.data.config.backupAutoDetect ?? true,
          backupRetentionCount: json.data.config.backupRetentionCount || 15,
          backupRetentionDays: json.data.config.backupRetentionDays || 90,
        });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [querySuffix]);

  useEffect(() => {
    load();
  }, [load, companyId]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/accounts/tally/backups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...policy, companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Failed to save backup policy");
      return;
    }
    setMessage("Backup folder & retention policy saved.");
    load();
  };

  const uploadFileList = async (rawFiles: FileList | null, resetInput: () => void) => {
    if (!rawFiles || rawFiles.length === 0) return;

    const allFiles = Array.from(rawFiles);
    const eligible: File[] = [];
    let skipped = 0;

    for (const file of allFiles) {
      const dotIdx = file.name.lastIndexOf(".");
      const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
      if (file.size > 0 && isAllowedTallyBackupExt(ext)) {
        eligible.push(file);
      } else {
        skipped++;
      }
    }

    if (eligible.length === 0) {
      setError(
        `No supported backup files found in selection (checked ${allFiles.length} file${allFiles.length === 1 ? "" : "s"}). Supported: Tally data/backup files (.tbk, .1800, .900, .500, .tsf, .001-.999) and archives (.zip, .xml, .bak, .tar, .gz, .json).`
      );
      resetInput();
      return;
    }

    setUploading(true);
    setError(null);
    setMessage(null);
    setBulkProgress({
      total: eligible.length,
      done: 0,
      currentFile: eligible[0].name,
      succeeded: 0,
      skipped,
      failed: [],
    });

    let succeeded = 0;
    const failed: Array<{ name: string; error: string }> = [];
    let lastVersion: number | null = null;
    let lastHash = "";

    try {
      for (let i = 0; i < eligible.length; i++) {
        const file = eligible[i];
        setBulkProgress({
          total: eligible.length,
          done: i,
          currentFile: file.name,
          succeeded,
          skipped,
          failed: [...failed],
        });

        try {
          const fd = new FormData();
          fd.append("file", file);
          if (companyId) fd.append("companyId", companyId);
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
          if (relPath) fd.append("originalPath", relPath);

          const res = await fetch("/api/accounts/tally/backups", { method: "POST", body: fd });
          const json = await res.json();
          if (!res.ok || !json.success) {
            throw new Error(json.error?.message || "Upload failed");
          }
          succeeded++;
          lastVersion = json.data.versionNumber;
          lastHash = json.data.sha256Hash || "";
        } catch (err: any) {
          failed.push({ name: file.name, error: err.message || "Upload failed" });
        }
      }

      setBulkProgress({
        total: eligible.length,
        done: eligible.length,
        currentFile: "",
        succeeded,
        skipped,
        failed,
      });

      if (eligible.length === 1 && succeeded === 1 && lastVersion !== null) {
        setMessage(
          `Backup v${lastVersion} stored and SHA-256 verified (${lastHash.slice(0, 16)}...).`
        );
      } else if (succeeded > 0) {
        const parts = [`${succeeded} backup${succeeded === 1 ? "" : "s"} uploaded & SHA-256 verified`];
        if (skipped > 0) parts.push(`${skipped} non-backup file${skipped === 1 ? "" : "s"} skipped`);
        if (failed.length > 0) parts.push(`${failed.length} failed`);
        setMessage(parts.join(" · ") + ".");
      }

      if (failed.length > 0) {
        const preview = failed
          .slice(0, 3)
          .map((f) => `${f.name}: ${f.error}`)
          .join("; ");
        setError(
          `Failed to upload ${failed.length} file${failed.length === 1 ? "" : "s"} (${preview}${failed.length > 3 ? "; ..." : ""}).`
        );
      }

      await load();
    } finally {
      setUploading(false);
      resetInput();
    }
  };

  const handleUploadBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    void uploadFileList(input.files, () => {
      input.value = "";
    });
  };

  const handleVerify = async (id: string) => {
    setError(null);
    const res = await fetch(`/api/accounts/tally/backups/${id}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Verification failed");
      return;
    }
    setMessage(json.data.check.verified ? "SHA-256 integrity verified on disk!" : "Checksum mismatch or file missing!");
    load();
  };

  const handleRequestRestore = async (id: string) => {
    const targetFolder = prompt("Enter target Windows folder for safe restore (will NOT overwrite protected backup):", policy.backupFolderPath || "C:\\TallyPrime\\Restore_Staging");
    if (!targetFolder) return;
    setError(null);
    const res = await fetch("/api/accounts/tally/backups/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backupId: id, targetFolder, companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Restore request failed");
      return;
    }
    setMessage("Authorized restore request created with checksum verification & pre-restore safety snapshot.");
    load();
  };

  const handleRestoreDecision = async (restoreLogId: string, decision: "APPROVE" | "COMPLETE" | "REJECT") => {
    setError(null);
    const res = await fetch("/api/accounts/tally/backups/restore", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restoreLogId, decision, companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Restore update failed");
      return;
    }
    setMessage(`Restore workflow status updated to ${json.data.status}.`);
    load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this backup version? (Protected last verified backups cannot be deleted)")) return;
    setError(null);
    const res = await fetch(`/api/accounts/tally/backups/${id}${querySuffix}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Delete blocked");
      return;
    }
    setMessage("Old backup version removed.");
    load();
  };

  const p = data?.permissions || {};

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tally Backup Manager"
        description="Automated Tally backup detection, SHA-256 checksum verification, protected version history, retention policies, and authorized restore workflow."
        actions={
          p.backupManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <label
                className={cn(
                  "cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-600/15 hover:bg-blue-600/25 text-blue-400 text-xs font-semibold transition-colors",
                  uploading && "opacity-60 pointer-events-none"
                )}
                title="Select a backup folder to bulk-upload all valid Tally backup files inside it"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderUp className="h-3.5 w-3.5" />}
                <span>Upload Folder (Bulk)</span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleUploadBackup}
                  disabled={uploading}
                  {...({ webkitdirectory: "", directory: "" } as any)}
                />
              </label>

              <label
                className={cn(
                  "cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors",
                  uploading && "opacity-60 pointer-events-none"
                )}
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{uploading ? "Verifying SHA-256..." : "Upload Backup(s)"}</span>
                <input
                  type="file"
                  multiple
                  accept=".tbk,.tsf,.001,.002,.003,.500,.900,.1800,.zip,.xml,.bak,.tar,.gz,.json,.cfg,.sav"
                  className="hidden"
                  onChange={handleUploadBackup}
                  disabled={uploading}
                />
              </label>
            </div>
          ) : undefined
        }
      />

      <TallySubnav companyName={companyName} />

      {bulkProgress && uploading && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-blue-300 flex items-center gap-1.5 truncate">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              Uploading {Math.min(bulkProgress.done + 1, bulkProgress.total)} of {bulkProgress.total}:{" "}
              <span className="font-mono text-white truncate">{bulkProgress.currentFile}</span>
            </span>
            <span className="font-mono text-blue-300 shrink-0">
              {Math.round((bulkProgress.done / Math.max(bulkProgress.total, 1)) * 100)}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{
                width: `${Math.round((bulkProgress.done / Math.max(bulkProgress.total, 1)) * 100)}%`,
              }}
            />
          </div>
          <div className="text-[11px] text-slate-400">
            Verified: <span className="text-emerald-400 font-mono">{bulkProgress.succeeded}</span>
            {bulkProgress.skipped > 0 && (
              <>
                {" · "}Skipped non-backup: <span className="font-mono">{bulkProgress.skipped}</span>
              </>
            )}
            {bulkProgress.failed.length > 0 && (
              <>
                {" · "}Failed: <span className="text-rose-400 font-mono">{bulkProgress.failed.length}</span>
              </>
            )}
          </div>
        </div>
      )}

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">{message}</div>}

      {/* Policy + Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form onSubmit={handleSavePolicy} className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
            <HardDriveDownload className="h-4 w-4 text-emerald-500" />
            <span>Backup Folder & Retention Policy</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-3">
              <label className="text-slate-400 text-[11px]">Windows Tally Backup Folder Path</label>
              <input
                disabled={!p.backupManage}
                value={policy.backupFolderPath}
                onChange={(e) => setPolicy({ ...policy, backupFolderPath: e.target.value })}
                placeholder="C:\TallyPrime\Data\Backups"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono mt-1"
              />
            </div>
            <div>
              <label className="text-slate-400 text-[11px]">Retain Versions</label>
              <input
                disabled={!p.backupManage}
                type="number"
                min={3}
                value={policy.backupRetentionCount}
                onChange={(e) => setPolicy({ ...policy, backupRetentionCount: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono mt-1"
              />
            </div>
            <div>
              <label className="text-slate-400 text-[11px]">Retain Days</label>
              <input
                disabled={!p.backupManage}
                type="number"
                min={7}
                value={policy.backupRetentionDays}
                onChange={(e) => setPolicy({ ...policy, backupRetentionDays: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono mt-1"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-300 mt-5">
              <input
                type="checkbox"
                disabled={!p.backupManage}
                checked={policy.backupAutoDetect}
                onChange={(e) => setPolicy({ ...policy, backupAutoDetect: e.target.checked })}
              />
              <span>Auto-detect new backups</span>
            </label>
          </div>
          {p.backupManage && (
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold">
              Save Policy
            </button>
          )}
        </form>

        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 space-y-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-emerald-400">
            <Lock className="h-4 w-4" />
            <span>Protection Status</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Total Versions</span>
            <span className="font-mono font-bold">{data?.retention?.totalVersions ?? 0}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Verified Versions</span>
            <span className="font-mono font-bold text-emerald-400">{data?.retention?.verifiedVersions ?? 0}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Total Storage</span>
            <span className="font-mono">{formatBytes(data?.retention?.totalBytes)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Retention Cleanup Eligible</span>
            <span className="font-mono text-amber-400">{data?.retention?.eligibleForCleanupCount ?? 0}</span>
          </div>
          <p className="text-[11px] text-slate-400 pt-2 border-t border-emerald-500/20">
            The latest SHA-256 verified backup is permanently locked and can never be overwritten or deleted until a newer backup passes verification.
          </p>
        </div>
      </div>

      {/* Backup Version History */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4 space-y-3">
        <div className="font-bold text-sm text-slate-900 dark:text-white">Backup Version History</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Ver</th>
                <th className="py-2 px-2">File Name</th>
                <th className="py-2 px-2">Source</th>
                <th className="py-2 px-2 text-right">Size</th>
                <th className="py-2 px-2">SHA-256</th>
                <th className="py-2 px-2">Integrity</th>
                <th className="py-2 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center"><Loader2 className="h-5 w-5 animate-spin inline text-blue-500" /></td></tr>
              ) : (data?.backups || []).length === 0 ? (
                <tr><td colSpan={7} className="py-8 text-center text-slate-400">No backups stored for this company yet.</td></tr>
              ) : (
                data.backups.map((b: any) => (
                  <tr key={b.id}>
                    <td className="py-2 px-3 font-mono font-bold">
                      v{b.versionNumber}
                      {b.isProtected && (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          <Lock className="h-2.5 w-2.5" /> PROTECTED
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[200px]">{b.fileName}</div>
                      <div className="text-[10px] text-slate-400">{new Date(b.createdAt).toLocaleString("en-IN")}</div>
                    </td>
                    <td className="py-2 px-2 text-slate-400">{b.source}</td>
                    <td className="py-2 px-2 text-right font-mono">{formatBytes(b.fileSize)}</td>
                    <td className="py-2 px-2 font-mono text-[10px] text-slate-400">{b.sha256Hash?.slice(0, 14)}…</td>
                    <td className="py-2 px-2">
                      <span className={cn("inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-semibold", b.isVerified ? "bg-emerald-500/10 text-emerald-400" : "bg-red-500/10 text-red-400")}>
                        {b.isVerified ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                        {b.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right space-x-2 whitespace-nowrap">
                      {p.backupManage && (
                        <button onClick={() => handleVerify(b.id)} className="text-cyan-400 hover:underline font-semibold inline-flex items-center gap-0.5">
                          <ShieldCheck className="h-3.5 w-3.5" /> Verify
                        </button>
                      )}
                      {p.backupDownload && (
                        <a href={`/api/accounts/tally/backups/${b.id}${querySuffix}`} className="text-blue-400 hover:underline font-semibold inline-flex items-center gap-0.5">
                          <Download className="h-3.5 w-3.5" /> Download
                        </a>
                      )}
                      {p.backupRestore && b.isVerified && (
                        <button onClick={() => handleRequestRestore(b.id)} className="text-amber-400 hover:underline font-semibold inline-flex items-center gap-0.5">
                          <RotateCcw className="h-3.5 w-3.5" /> Restore
                        </button>
                      )}
                      {p.backupDelete && !b.isProtected && (
                        <button onClick={() => handleDelete(b.id)} className="text-red-400 hover:text-red-300">
                          <Trash2 className="h-3.5 w-3.5 inline" />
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

      {/* Restore Workflow Audit */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4 space-y-3">
        <div className="font-bold text-sm text-slate-900 dark:text-white">Authorized Restore Workflow Logs</div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Version</th>
                <th className="py-2 px-2">Target Folder</th>
                <th className="py-2 px-2">Requested By</th>
                <th className="py-2 px-2">Status</th>
                <th className="py-2 px-3 text-right">Workflow Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {(data?.restoreLogs || []).length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-slate-400">No restore requests recorded.</td></tr>
              ) : (
                data.restoreLogs.map((r: any) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-mono font-bold">v{r.backup?.versionNumber}</td>
                    <td className="py-2 px-2 font-mono text-[11px]">{r.targetFolder}</td>
                    <td className="py-2 px-2 text-slate-400">{r.requestedByName || r.requestedById}</td>
                    <td className="py-2 px-2">
                      <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", r.status === "COMPLETED" ? "bg-emerald-500/10 text-emerald-400" : r.status === "REJECTED" || r.status === "FAILED" ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400")}>
                        {r.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right space-x-2">
                      {p.backupRestore && r.status === "REQUESTED" && (
                        <>
                          <button onClick={() => handleRestoreDecision(r.id, "APPROVE")} className="text-emerald-400 font-semibold hover:underline">Approve</button>
                          <button onClick={() => handleRestoreDecision(r.id, "REJECT")} className="text-red-400 font-semibold hover:underline">Reject</button>
                        </>
                      )}
                      {p.backupRestore && r.status === "APPROVED" && (
                        <button onClick={() => handleRestoreDecision(r.id, "COMPLETE")} className="text-blue-400 font-semibold hover:underline">Mark Restored</button>
                      )}
                    </td>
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
