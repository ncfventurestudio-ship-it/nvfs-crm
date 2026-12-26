"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Plug,
  CheckCircle2,
  XCircle,
  Loader2,
  RefreshCw,
  KeyRound,
  Copy,
  Building2,
  Plus,
  Trash2,
  Activity,
  Unplug,
  ShieldAlert,
  Download,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

export default function TallyIntegrationPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [plainToken, setPlainToken] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [connection, setConnection] = useState<any>(null);
  const [mappings, setMappings] = useState<any[]>([]);
  const [testResult, setTestResult] = useState<any>(null);

  const [form, setForm] = useState({
    connectorName: "TallyPrime Windows Connector",
    host: "http://127.0.0.1",
    port: 9000,
    syncDirection: "BIDIRECTIONAL",
    autoSyncEnabled: false,
    syncIntervalMinutes: 60,
    backupFolderPath: "C:\\TallyPrime\\Data\\Backups",
    backupAutoDetect: true,
    backupRetentionCount: 15,
    backupRetentionDays: 90,
  });

  const [newMapping, setNewMapping] = useState({
    tallyCompanyName: "",
    gstin: "",
    state: "",
    isDefault: false,
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/accounts/tally/connection${querySuffix}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to load Tally connection details");
      }
      setPermissions(json.data.permissions || {});
      setConnection(json.data.connection);
      setMappings(json.data.mappings || []);
      if (json.data.connection) {
        const c = json.data.connection;
        setForm({
          connectorName: c.connectorName || "TallyPrime Windows Connector",
          host: c.host || "http://127.0.0.1",
          port: c.port || 9000,
          syncDirection: c.syncDirection || "BIDIRECTIONAL",
          autoSyncEnabled: Boolean(c.autoSyncEnabled),
          syncIntervalMinutes: c.syncIntervalMinutes || 60,
          backupFolderPath: c.backupFolderPath || "",
          backupAutoDetect: c.backupAutoDetect ?? true,
          backupRetentionCount: c.backupRetentionCount || 15,
          backupRetentionDays: c.backupRetentionDays || 90,
        });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [querySuffix]);

  useEffect(() => {
    fetchData();
  }, [fetchData, companyId]);

  const handleDownloadOneClickConnector = async () => {
    if (
      connection?.hasToken &&
      !confirm(
        "Downloading a new One-Click Connector rotates your company token. Any previously running connector will stop authenticating until you run Install-And-Start.bat from this new ZIP. Continue?"
      )
    ) {
      return;
    }
    setDownloading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/accounts/tally/connector/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, companyId }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error?.message || "Failed to generate one-click connector package");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const nameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename = nameMatch?.[1] || "NFVS-Tally-Connector.zip";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setPlainToken(null);
      setMessage(`Downloaded ${filename}! Unzip it and double-click Install-And-Start.bat — everything is pre-configured.`);
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  };

  const handleSave = async (generateToken = false) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/accounts/tally/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, companyId, generateToken, isEnabled: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to save configuration");
      setConnection(json.data.connection);
      if (json.data.plainConnectorToken) {
        setPlainToken(json.data.plainConnectorToken);
        setMessage("Connection saved and new Windows Connector token generated. Copy it now (shown only once).");
      } else {
        setMessage("TallyPrime connection settings saved.");
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("Disconnect TallyPrime and disable scheduled sync for this company?")) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/accounts/tally/connection${querySuffix}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to disconnect");
      setConnection(json.data.connection);
      setMessage("TallyPrime disconnected safely.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setError(null);
    setMessage(null);
    setTestResult(null);
    try {
      const res = await fetch("/api/accounts/tally/connection/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Connection test failed");
      setTestResult(json.data);
      if (json.data.connection) setConnection(json.data.connection);
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setTesting(false);
    }
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMapping.tallyCompanyName.trim()) return;
    setError(null);
    try {
      const res = await fetch("/api/accounts/tally/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newMapping, companyId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to add company mapping");
      setNewMapping({ tallyCompanyName: "", gstin: "", state: "", isDefault: false });
      setMessage("Tally company mapping saved.");
      fetchData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSetDefaultMapping = async (id: string) => {
    const res = await fetch("/api/accounts/tally/companies", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, isDefault: true, companyId }),
    });
    if (res.ok) fetchData();
  };

  const handleDeleteMapping = async (id: string) => {
    if (!confirm("Remove this Tally company mapping?")) return;
    const res = await fetch(`/api/accounts/tally/companies?id=${encodeURIComponent(id)}${companyId ? `&companyId=${encodeURIComponent(companyId)}` : ""}`, {
      method: "DELETE",
    });
    if (res.ok) fetchData();
  };

  const canConfigure = Boolean(permissions.configure);

  return (
    <div className="space-y-5">
      <PageHeader
        title="TallyPrime Integration & Connector"
        description="Configure TallyPrime XML/HTTP connectivity, Windows Connector authentication, and company-level mappings strictly inside Accounts."
        badge={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border",
              connection?.status === "CONNECTED"
                ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
                : connection?.status === "ERROR"
                ? "bg-red-500/10 text-red-400 border-red-500/30"
                : "bg-slate-500/10 text-slate-400 border-slate-500/30"
            )}
          >
            {connection?.status === "CONNECTED" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {connection?.status || "DISCONNECTED"}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canConfigure && (
              <button
                onClick={handleDownloadOneClickConnector}
                disabled={downloading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow-xs disabled:opacity-50"
              >
                {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                <span>Download One-Click Connector</span>
              </button>
            )}
            <button
              onClick={handleTestConnection}
              disabled={!canConfigure || testing}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5 text-blue-500" />}
              <span>Test Connection</span>
            </button>
            {connection?.isEnabled && canConfigure && (
              <button
                onClick={handleDisconnect}
                disabled={saving}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs font-semibold text-red-400 hover:bg-red-500/20 disabled:opacity-50"
              >
                <Unplug className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            )}
          </div>
        }
      />

      <TallySubnav companyName={companyName} />

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400 flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
          {message}
        </div>
      )}

      {plainToken && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
              <KeyRound className="h-4 w-4" />
              New Windows Connector Token (Copy & store securely — shown only once)
            </span>
            <button
              onClick={() => navigator.clipboard.writeText(plainToken)}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-semibold"
            >
              <Copy className="h-3 w-3" />
              Copy Token
            </button>
          </div>
          <code className="block p-2.5 rounded-lg bg-slate-950 text-emerald-400 text-xs font-mono break-all">
            {plainToken}
          </code>
        </div>
      )}

      {testResult && (
        <div
          className={cn(
            "rounded-xl border p-4 text-xs space-y-1",
            testResult.reachable
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/30 bg-red-500/10 text-red-300"
          )}
        >
          <div className="font-bold">
            Connection Test: {testResult.reachable ? `REACHABLE (${testResult.mode})` : "UNREACHABLE"}
            {testResult.latencyMs !== null && ` • ${testResult.latencyMs}ms`}
          </div>
          {testResult.error && <div className="text-red-400">{testResult.error}</div>}
          {testResult.note && <div>{testResult.note}</div>}
          <div>Detected Companies: {testResult.detectedCompanies?.length || 0}</div>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Connection Configuration Form */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Plug className="h-4 w-4 text-blue-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">TallyPrime Connection Settings</h2>
              </div>
              {!canConfigure && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/30">
                  Read-only (requires tally:configure)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Connector Name</label>
                <input
                  disabled={!canConfigure}
                  value={form.connectorName}
                  onChange={(e) => setForm({ ...form, connectorName: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Sync Direction</label>
                <select
                  disabled={!canConfigure}
                  value={form.syncDirection}
                  onChange={(e) => setForm({ ...form, syncDirection: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
                >
                  <option value="BIDIRECTIONAL">Bidirectional (CRM ↔ Tally)</option>
                  <option value="CRM_TO_TALLY">CRM → TallyPrime</option>
                  <option value="TALLY_TO_CRM">TallyPrime → CRM</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">TallyPrime Host URL</label>
                <input
                  disabled={!canConfigure}
                  value={form.host}
                  onChange={(e) => setForm({ ...form, host: e.target.value })}
                  placeholder="http://127.0.0.1"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">TallyPrime XML Port</label>
                <input
                  disabled={!canConfigure}
                  type="number"
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Backup Folder Path (Windows)</label>
                <input
                  disabled={!canConfigure}
                  value={form.backupFolderPath}
                  onChange={(e) => setForm({ ...form, backupFolderPath: e.target.value })}
                  placeholder="C:\TallyPrime\Data\Backups"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Auto-Sync Interval (minutes)</label>
                <input
                  disabled={!canConfigure}
                  type="number"
                  min={5}
                  max={1440}
                  value={form.syncIntervalMinutes}
                  onChange={(e) => setForm({ ...form, syncIntervalMinutes: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
                />
              </div>
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  disabled={!canConfigure}
                  checked={form.autoSyncEnabled}
                  onChange={(e) => setForm({ ...form, autoSyncEnabled: e.target.checked })}
                />
                <span>Enable Scheduled Synchronization</span>
              </label>
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  disabled={!canConfigure}
                  checked={form.backupAutoDetect}
                  onChange={(e) => setForm({ ...form, backupAutoDetect: e.target.checked })}
                />
                <span>Enable Automatic Backup Detection</span>
              </label>
            </div>

            {canConfigure && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => handleSave(false)}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  <span>Save & Connect Settings</span>
                </button>
                <button
                  onClick={() => handleSave(true)}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{connection?.hasToken ? "Rotate Connector Token" : "Generate Connector Token"}</span>
                </button>
              </div>
            )}
          </div>

          {/* Connector Health Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-2">
              Connector Health & Agent
            </h2>
            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-400">Heartbeat</span>
                <span className={connection?.connectorOnline ? "text-emerald-400 font-semibold" : "text-slate-400"}>
                  {connection?.connectorOnline ? "ONLINE" : "OFFLINE"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Token Prefix</span>
                <span className="font-mono text-slate-300">{connection?.connectorTokenPrefix || "Not generated"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Connector Version</span>
                <span className="font-mono text-slate-300">{connection?.connectorVersion || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Last Latency</span>
                <span className="font-mono text-slate-300">{connection?.lastLatencyMs ? `${connection.lastLatencyMs} ms` : "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Last Sync</span>
                <span className="text-slate-300">
                  {connection?.lastSuccessfulSyncAt ? new Date(connection.lastSuccessfulSyncAt).toLocaleString("en-IN") : "Never"}
                </span>
              </div>
            </div>

            {connection?.lastError && (
              <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-2.5 text-[11px] text-red-400">
                {connection.lastError}
              </div>
            )}

            <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-emerald-500/30 p-3 space-y-2 text-[11px] text-slate-400">
              <div className="font-semibold text-emerald-400">One-Click Auto Setup</div>
              <div>No Notepad or PowerShell needed. Your token, CRM URL, Port 9000, and backup folder are pre-filled automatically.</div>
              <div>1. Click <strong>Download One-Click Connector</strong></div>
              <div>2. Unzip the folder on your Tally PC</div>
              <div>3. Double-click <code>Install-And-Start.bat</code></div>
              {canConfigure && (
                <button
                  onClick={handleDownloadOneClickConnector}
                  disabled={downloading}
                  className="w-full mt-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  <span>Download Ready-to-Run ZIP</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Company-to-Tally-Company Mapping */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-blue-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              TallyPrime Company Mapping ({companyName})
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">{mappings.length} mapped</span>
        </div>

        {canConfigure && (
          <form onSubmit={handleAddMapping} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <input
              required
              value={newMapping.tallyCompanyName}
              onChange={(e) => setNewMapping({ ...newMapping, tallyCompanyName: e.target.value })}
              placeholder="Exact TallyPrime company name"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <input
              value={newMapping.gstin}
              onChange={(e) => setNewMapping({ ...newMapping, gstin: e.target.value.toUpperCase() })}
              placeholder="GSTIN (optional)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
            />
            <input
              value={newMapping.state}
              onChange={(e) => setNewMapping({ ...newMapping, state: e.target.value })}
              placeholder="State (e.g. Maharashtra)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <button
              type="submit"
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-3 py-2 flex items-center justify-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Mapping</span>
            </button>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Tally Company Name</th>
                <th className="py-2 px-3">GSTIN</th>
                <th className="py-2 px-3">State</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {mappings.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    No TallyPrime companies mapped yet. Click &quot;Test Connection&quot; to auto-detect or add manually above.
                  </td>
                </tr>
              ) : (
                mappings.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {m.tallyCompanyName}
                      {m.isDefault && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30">
                          DEFAULT
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{m.gstin || "—"}</td>
                    <td className="py-2.5 px-3 text-slate-400">{m.state || "—"}</td>
                    <td className="py-2.5 px-3">
                      <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        {m.isActive ? "ACTIVE" : "INACTIVE"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-2">
                      {canConfigure && !m.isDefault && (
                        <button
                          onClick={() => handleSetDefaultMapping(m.id)}
                          className="text-blue-400 hover:underline font-semibold"
                        >
                          Set Default
                        </button>
                      )}
                      {canConfigure && (
                        <button
                          onClick={() => handleDeleteMapping(m.id)}
                          className="text-red-400 hover:text-red-300 inline-flex items-center"
                          title="Delete mapping"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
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
    </div>
  );
}
