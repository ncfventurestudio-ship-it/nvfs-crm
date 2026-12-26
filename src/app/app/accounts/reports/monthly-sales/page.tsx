"use client";

import React, { useState, useEffect, useMemo, useCallback, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  TrendingUp,
  TrendingDown,
  Loader2,
  Calendar,
  FileSpreadsheet,
  FileText,
  Award,
  IndianRupee,
  Wallet,
  Receipt,
  LineChart,
  GitCompareArrows,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  downloadExcelXlsx,
  exportLedgerPdf,
} from "@/modules/accounts/lib/ledger-export";

interface MonthRow {
  monthIndex: number;
  year: number;
  label: string;
  fullLabel: string;
  sales: number;
  tax: number;
  grossSales: number;
  invoiceCount: number;
  collections: number;
  purchases: number;
  expenses: number;
  totalOutflow: number;
  netProfit: number;
  momGrowthPct: number | null;
  compareSales: number;
  compareGrossSales: number;
  compareCollections: number;
  compareOutflow: number;
  compareNetProfit: number;
  yoyGrowthPct: number | null;
}

interface MonthlySalesReport {
  fiscalYear: string;
  compareFiscalYear: string;
  availableYears: Array<{ value: string; label: string }>;
  months: MonthRow[];
  summary: {
    totalSales: number;
    totalTax: number;
    totalGrossSales: number;
    totalInvoices: number;
    totalCollections: number;
    collectionRate: number;
    totalPurchases: number;
    totalExpenses: number;
    totalOutflow: number;
    totalNetProfit: number;
    netMarginPct: number;
    avgMonthlySales: number;
    bestMonth: { label: string; sales: number } | null;
    compareTotalSales: number;
    compareTotalCollections: number;
    compareTotalOutflow: number;
    compareTotalProfit: number;
    yoySalesGrowthPct: number | null;
    yoyProfitGrowthPct: number | null;
  };
}

type ChartMode = "OVERVIEW" | "YOY" | "TREND";

interface SeriesConfig {
  key: keyof MonthRow;
  label: string;
  color: string;
  stroke: string;
}

const fmt = (val: number) => {
  const rounded = Math.round(val || 0);
  const abs = Math.abs(rounded).toLocaleString("en-IN");
  return rounded < 0 ? `-₹${abs}` : `₹${abs}`;
};

const fmtShort = (val: number) => {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(1)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}K`;
  return `${sign}₹${Math.round(abs)}`;
};

function GrowthBadge({ value, label }: { value: number | null; label?: string }) {
  if (value === null || !Number.isFinite(value)) {
    return <span className="text-[10px] text-slate-500">—</span>;
  }
  const positive = value >= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold font-mono whitespace-nowrap",
        positive
          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
          : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
      )}
    >
      {positive ? (
        <TrendingUp className="h-2.5 w-2.5" />
      ) : (
        <TrendingDown className="h-2.5 w-2.5" />
      )}
      {positive ? "+" : ""}
      {value.toFixed(1)}%{label ? ` ${label}` : ""}
    </span>
  );
}

function MonthlySalesReportInner() {
  const searchParams = useSearchParams();
  const initialFy = searchParams.get("fy") || "";
  const [report, setReport] = useState<MonthlySalesReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedFy, setSelectedFy] = useState<string>(initialFy);
  const [compareFy, setCompareFy] = useState<string>("");
  const [chartMode, setChartMode] = useState<ChartMode>("OVERVIEW");
  const [hiddenSeries, setHiddenSeries] = useState<Record<string, boolean>>({});
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: "MONTHLY_SALES" });
      if (selectedFy) qs.set("fy", selectedFy);
      if (compareFy) qs.set("compareFy", compareFy);
      const res = await fetch(`/api/accounts/reports?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to load monthly sales report");
      }
      setReport(json.data);
      if (!selectedFy) setSelectedFy(json.data.fiscalYear);
      if (!compareFy) setCompareFy(json.data.compareFiscalYear);
    } catch (err: any) {
      setError(err.message || "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [selectedFy, compareFy]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const activeSeries: SeriesConfig[] = useMemo(() => {
    if (!report) return [];
    if (chartMode === "YOY") {
      const list: SeriesConfig[] = [
        {
          key: "sales",
          label: `FY ${report.fiscalYear} Sales`,
          color: "#10b981",
          stroke: "#10b981",
        },
      ];
      if (report.compareFiscalYear !== "NONE") {
        list.push({
          key: "compareSales",
          label: `FY ${report.compareFiscalYear} Sales`,
          color: "#64748b",
          stroke: "#94a3b8",
        });
      }
      return list;
    }
    if (chartMode === "TREND") {
      const list: SeriesConfig[] = [
        { key: "sales", label: "Sales (ex-GST)", color: "#10b981", stroke: "#10b981" },
        { key: "collections", label: "Collections", color: "#06b6d4", stroke: "#06b6d4" },
        { key: "netProfit", label: "Net Profit", color: "#a855f7", stroke: "#a855f7" },
      ];
      if (report.compareFiscalYear !== "NONE") {
        list.push({
          key: "compareSales",
          label: `FY ${report.compareFiscalYear} Sales`,
          color: "#64748b",
          stroke: "#94a3b8",
        });
      }
      return list;
    }
    return [
      { key: "sales", label: "Sales (ex-GST)", color: "#10b981", stroke: "#10b981" },
      { key: "collections", label: "Collections", color: "#06b6d4", stroke: "#06b6d4" },
      { key: "totalOutflow", label: "Purchases & Expenses", color: "#f59e0b", stroke: "#f59e0b" },
    ];
  }, [report, chartMode]);

  const visibleSeries = useMemo(
    () => activeSeries.filter((s) => !hiddenSeries[s.key]),
    [activeSeries, hiddenSeries]
  );

  const toggleSeries = (key: string) => {
    setHiddenSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Chart geometry (SVG coordinate space)
  const SVG_W = 960;
  const SVG_H = 300;
  const PAD_L = 66;
  const PAD_R = 20;
  const PAD_T = 18;
  const PAD_B = 34;
  const PLOT_W = SVG_W - PAD_L - PAD_R;
  const PLOT_H = SVG_H - PAD_T - PAD_B;

  const { maxVal, minVal, ticks } = useMemo(() => {
    const months = report?.months || [];
    let hi = 0;
    let lo = 0;
    for (const m of months) {
      for (const s of visibleSeries) {
        const v = Number(m[s.key]) || 0;
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
    }
    if (hi <= 0 && lo >= 0) hi = 100000;
    const rawRange = hi - lo || 1;
    const niceStep = (() => {
      const rough = rawRange / 4;
      const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
      const norm = rough / pow10;
      if (norm <= 1) return 1 * pow10;
      if (norm <= 2) return 2 * pow10;
      if (norm <= 2.5) return 2.5 * pow10;
      if (norm <= 5) return 5 * pow10;
      return 10 * pow10;
    })();
    const top = Math.ceil(hi / niceStep) * niceStep;
    const bottom = lo < 0 ? Math.floor(lo / niceStep) * niceStep : 0;
    const tickArr: number[] = [];
    for (let t = bottom; t <= top + niceStep * 0.01; t += niceStep) {
      tickArr.push(Math.round(t));
    }
    return { maxVal: top, minVal: bottom, ticks: tickArr };
  }, [report, visibleSeries]);

  const yFor = (v: number) => {
    const range = maxVal - minVal || 1;
    return PAD_T + ((maxVal - v) / range) * PLOT_H;
  };
  const zeroY = yFor(0);

  const slotW = PLOT_W / 12;
  const hoveredMonth =
    hoveredIdx !== null && report?.months?.[hoveredIdx] ? report.months[hoveredIdx] : null;

  const handleExportExcel = () => {
    if (!report) return;
    const hasCompare = report.compareFiscalYear !== "NONE";
    const headers = [
      "Month",
      "Invoices",
      "Sales (ex-GST) (₹)",
      "GST / Tax (₹)",
      "Gross Sales (₹)",
      "Collections (₹)",
      "Purchases (₹)",
      "Expenses (₹)",
      "Net Profit (₹)",
      ...(hasCompare ? [`FY ${report.compareFiscalYear} Sales (₹)`, "YoY Growth %"] : []),
      "MoM Growth %",
    ];
    const rows = report.months.map((m) => [
      m.fullLabel,
      m.invoiceCount,
      m.sales,
      m.tax,
      m.grossSales,
      m.collections,
      m.purchases,
      m.expenses,
      m.netProfit,
      ...(hasCompare ? [m.compareSales, m.yoyGrowthPct ?? ""] : []),
      m.momGrowthPct ?? "",
    ]);
    rows.push([
      `FY ${report.fiscalYear} Total`,
      report.summary.totalInvoices,
      report.summary.totalSales,
      report.summary.totalTax,
      report.summary.totalGrossSales,
      report.summary.totalCollections,
      report.summary.totalPurchases,
      report.summary.totalExpenses,
      report.summary.totalNetProfit,
      ...(hasCompare
        ? [report.summary.compareTotalSales, report.summary.yoySalesGrowthPct ?? ""]
        : []),
      "",
    ]);
    downloadExcelXlsx(`monthly-sales-report-FY-${report.fiscalYear}.xlsx`, [
      {
        name: `FY ${report.fiscalYear} Sales`,
        headers,
        rows,
        boldLastRow: true,
      },
    ]);
  };

  const handleExportPdf = () => {
    if (!report) return;
    const hasCompare = report.compareFiscalYear !== "NONE";
    exportLedgerPdf({
      title: `Monthly Sales & Accounts Report — FY ${report.fiscalYear}`,
      subtitle: hasCompare
        ? `Compared with FY ${report.compareFiscalYear} (Apr–Mar)`
        : "Indian Financial Year Breakdown (Apr–Mar)",
      meta: [
        { label: "Total Sales (ex-GST)", value: fmt(report.summary.totalSales) },
        { label: "Collections", value: `${fmt(report.summary.totalCollections)} (${report.summary.collectionRate}%)` },
        { label: "Purchases & Expenses", value: fmt(report.summary.totalOutflow) },
        { label: "Net Profit", value: `${fmt(report.summary.totalNetProfit)} (${report.summary.netMarginPct}%)` },
      ],
      columns: [
        { label: "Month", width: 10 },
        { label: "Inv", align: "right", width: 6 },
        { label: "Sales (ex-GST)", align: "right", width: 12 },
        { label: "GST", align: "right", width: 10 },
        { label: "Gross Sales", align: "right", width: 12 },
        { label: "Collections", align: "right", width: 11 },
        { label: "Outflow", align: "right", width: 11 },
        { label: "Net Profit", align: "right", width: 11 },
        ...(hasCompare
          ? [
              { label: `FY ${report.compareFiscalYear}`, align: "right" as const, width: 10 },
              { label: "YoY %", align: "right" as const, width: 7 },
            ]
          : [{ label: "MoM %", align: "right" as const, width: 17 }]),
      ],
      rows: report.months.map((m) => [
        m.fullLabel,
        m.invoiceCount,
        fmt(m.sales),
        fmt(m.tax),
        fmt(m.grossSales),
        fmt(m.collections),
        fmt(m.totalOutflow),
        fmt(m.netProfit),
        ...(hasCompare
          ? [fmt(m.compareSales), m.yoyGrowthPct !== null ? `${m.yoyGrowthPct > 0 ? "+" : ""}${m.yoyGrowthPct}%` : "—"]
          : [m.momGrowthPct !== null ? `${m.momGrowthPct > 0 ? "+" : ""}${m.momGrowthPct}%` : "—"]),
      ]),
      footerRow: [
        "Total",
        report.summary.totalInvoices,
        fmt(report.summary.totalSales),
        fmt(report.summary.totalTax),
        fmt(report.summary.totalGrossSales),
        fmt(report.summary.totalCollections),
        fmt(report.summary.totalOutflow),
        fmt(report.summary.totalNetProfit),
        ...(hasCompare
          ? [
              fmt(report.summary.compareTotalSales),
              report.summary.yoySalesGrowthPct !== null
                ? `${report.summary.yoySalesGrowthPct > 0 ? "+" : ""}${report.summary.yoySalesGrowthPct}%`
                : "—",
            ]
          : ["—"]),
      ],
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <Link
            href="/app/accounts/reports"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-white mb-2"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Back to Reports Hub</span>
          </Link>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-500">
              <BarChart3 className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Monthly Sales &amp; Accounts Comparison
            </h1>
            {report && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                FY {report.fiscalYear}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Month-by-month sales, collections, purchases, expenses, and net profit with interactive year-over-year comparison graphs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-2.5 py-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={selectedFy}
              onChange={(e) => setSelectedFy(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none"
            >
              {(report?.availableYears || []).map((y) => (
                <option key={y.value} value={y.value} className="bg-white dark:bg-slate-900">
                  {y.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-2.5 py-1.5">
            <GitCompareArrows className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-[11px] text-slate-400">vs</span>
            <select
              value={compareFy}
              onChange={(e) => setCompareFy(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none"
            >
              <option value="NONE" className="bg-white dark:bg-slate-900">
                No Comparison
              </option>
              {(report?.availableYears || []).map((y) => (
                <option key={y.value} value={y.value} className="bg-white dark:bg-slate-900">
                  {y.label}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleExportExcel}
            disabled={!report}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-emerald-500 dark:text-emerald-400 transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>

          <button
            onClick={handleExportPdf}
            disabled={!report}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-rose-500 dark:text-rose-400 transition-colors"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
          {error}
        </div>
      )}

      {loading || !report ? (
        <div className="py-24 text-center text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-cyan-500 mb-2" />
          <span className="text-xs">Building Monthly Sales &amp; Comparison Report...</span>
        </div>
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Total Sales (ex-GST)
                </span>
                <IndianRupee className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                {fmt(report.summary.totalSales)}
              </div>
              <div className="flex items-center justify-between mt-2 gap-2">
                <span className="text-[11px] text-slate-400">
                  {report.summary.totalInvoices} invoices · Avg {fmtShort(report.summary.avgMonthlySales)}/mo
                </span>
                {report.compareFiscalYear !== "NONE" && (
                  <GrowthBadge value={report.summary.yoySalesGrowthPct} label="YoY" />
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Collections Received
                </span>
                <Wallet className="h-4 w-4 text-cyan-500" />
              </div>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                {fmt(report.summary.totalCollections)}
              </div>
              <div className="text-[11px] text-slate-400 mt-2">
                Collection Rate:{" "}
                <span className="font-semibold text-cyan-400 font-mono">
                  {report.summary.collectionRate}%
                </span>{" "}
                of Gross Sales ({fmtShort(report.summary.totalGrossSales)})
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Purchases &amp; Expenses
                </span>
                <Receipt className="h-4 w-4 text-amber-500" />
              </div>
              <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                {fmt(report.summary.totalOutflow)}
              </div>
              <div className="text-[11px] text-slate-400 mt-2 font-mono">
                Purchases {fmtShort(report.summary.totalPurchases)} · Exp {fmtShort(report.summary.totalExpenses)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Net Profit
                </span>
                <Award className="h-4 w-4 text-purple-400" />
              </div>
              <div
                className={cn(
                  "text-xl font-bold font-mono",
                  report.summary.totalNetProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                )}
              >
                {fmt(report.summary.totalNetProfit)}
              </div>
              <div className="flex items-center justify-between mt-2 gap-2">
                <span className="text-[11px] text-slate-400">
                  Margin:{" "}
                  <span className="font-semibold text-purple-400 font-mono">
                    {report.summary.netMarginPct}%
                  </span>
                </span>
                {report.summary.bestMonth && (
                  <span className="text-[10px] text-emerald-400 font-semibold truncate">
                    Peak: {report.summary.bestMonth.label}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Comparison Graph */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-5 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {chartMode === "OVERVIEW"
                    ? `Monthly Sales vs Collections & Outflow (FY ${report.fiscalYear})`
                    : chartMode === "YOY"
                    ? `Year-over-Year Monthly Sales (FY ${report.fiscalYear}${
                        report.compareFiscalYear !== "NONE"
                          ? ` vs FY ${report.compareFiscalYear}`
                          : ""
                      })`
                    : `Monthly Performance Trend (FY ${report.fiscalYear})`}
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Hover any month to inspect exact figures. Click a legend item to toggle its visibility.
                </p>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1 w-fit">
                <button
                  onClick={() => setChartMode("OVERVIEW")}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                    chartMode === "OVERVIEW"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-500 dark:text-slate-400 hover:text-white"
                  )}
                >
                  <BarChart3 className="h-3 w-3" />
                  <span>Overview</span>
                </button>
                <button
                  onClick={() => setChartMode("YOY")}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                    chartMode === "YOY"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-500 dark:text-slate-400 hover:text-white"
                  )}
                >
                  <GitCompareArrows className="h-3 w-3" />
                  <span>YoY Compare</span>
                </button>
                <button
                  onClick={() => setChartMode("TREND")}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors",
                    chartMode === "TREND"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-500 dark:text-slate-400 hover:text-white"
                  )}
                >
                  <LineChart className="h-3 w-3" />
                  <span>Trend Line</span>
                </button>
              </div>
            </div>

            {/* Interactive Legend */}
            <div className="flex flex-wrap items-center gap-3">
              {activeSeries.map((s) => {
                const isHidden = Boolean(hiddenSeries[s.key]);
                return (
                  <button
                    key={s.key}
                    onClick={() => toggleSeries(s.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all",
                      isHidden
                        ? "opacity-40 border-slate-300 dark:border-slate-700 text-slate-500"
                        : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                    )}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: s.color }}
                    />
                    {s.label}
                  </button>
                );
              })}
            </div>

            {/* Responsive SVG Chart */}
            <div className="relative w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="w-full min-w-[640px] h-auto select-none"
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {/* Gridlines & Y-Axis Labels */}
                {ticks.map((t) => {
                  const y = yFor(t);
                  return (
                    <g key={t}>
                      <line
                        x1={PAD_L}
                        x2={SVG_W - PAD_R}
                        y1={y}
                        y2={y}
                        stroke={t === 0 ? "#475569" : "#1e293b"}
                        strokeWidth={t === 0 ? 1.2 : 1}
                        strokeDasharray={t === 0 ? undefined : "4 4"}
                      />
                      <text
                        x={PAD_L - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#94a3b8"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                      >
                        {fmtShort(t)}
                      </text>
                    </g>
                  );
                })}

                {/* Hover column highlight */}
                {hoveredIdx !== null && (
                  <rect
                    x={PAD_L + hoveredIdx * slotW}
                    y={PAD_T}
                    width={slotW}
                    height={PLOT_H}
                    fill="#334155"
                    opacity={0.18}
                    rx={4}
                  />
                )}

                {/* Bars (Overview / YoY) */}
                {chartMode !== "TREND" &&
                  report.months.map((m, idx) => {
                    const count = Math.max(visibleSeries.length, 1);
                    const groupW = slotW * 0.68;
                    const gap = 3;
                    const barW = Math.max(4, (groupW - gap * (count - 1)) / count);
                    const startX = PAD_L + idx * slotW + (slotW - groupW) / 2;

                    return (
                      <g key={m.fullLabel}>
                        {visibleSeries.map((s, sIdx) => {
                          const v = Number(m[s.key]) || 0;
                          const y = yFor(Math.max(0, v));
                          const h = Math.abs(yFor(v) - zeroY);
                          const topY = v >= 0 ? y : zeroY;
                          return (
                            <rect
                              key={s.key}
                              x={startX + sIdx * (barW + gap)}
                              y={topY}
                              width={barW}
                              height={Math.max(h, v !== 0 ? 2 : 0)}
                              fill={s.color}
                              rx={3}
                              opacity={hoveredIdx === null || hoveredIdx === idx ? 0.92 : 0.45}
                              className="transition-opacity duration-150"
                            />
                          );
                        })}
                      </g>
                    );
                  })}

                {/* Trend Lines */}
                {chartMode === "TREND" &&
                  visibleSeries.map((s) => {
                    const points = report.months.map((m, idx) => ({
                      x: PAD_L + idx * slotW + slotW / 2,
                      y: yFor(Number(m[s.key]) || 0),
                      v: Number(m[s.key]) || 0,
                    }));
                    const d = points
                      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                      .join(" ");
                    return (
                      <g key={s.key}>
                        <path
                          d={d}
                          fill="none"
                          stroke={s.stroke}
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                        {points.map((p, i) => (
                          <circle
                            key={i}
                            cx={p.x}
                            cy={p.y}
                            r={hoveredIdx === i ? 5 : 3}
                            fill={hoveredIdx === i ? "#ffffff" : s.stroke}
                            stroke={s.stroke}
                            strokeWidth={2}
                          />
                        ))}
                      </g>
                    );
                  })}

                {/* X-Axis labels + invisible hover hitboxes */}
                {report.months.map((m, idx) => (
                  <g key={`x-${m.fullLabel}`}>
                    <text
                      x={PAD_L + idx * slotW + slotW / 2}
                      y={SVG_H - 12}
                      textAnchor="middle"
                      fill={hoveredIdx === idx ? "#f8fafc" : "#94a3b8"}
                      fontSize="10"
                      fontWeight={hoveredIdx === idx ? "700" : "500"}
                    >
                      {m.label}
                    </text>
                    <rect
                      x={PAD_L + idx * slotW}
                      y={PAD_T}
                      width={slotW}
                      height={PLOT_H + PAD_B}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                    />
                  </g>
                ))}
              </svg>

              {/* Floating Hover Details Bar */}
              {hoveredMonth && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">{hoveredMonth.fullLabel}</span>
                    <span className="text-[10px] text-slate-400">
                      ({hoveredMonth.invoiceCount} invoices)
                    </span>
                    {report.compareFiscalYear !== "NONE" && (
                      <GrowthBadge value={hoveredMonth.yoyGrowthPct} label="YoY" />
                    )}
                    <GrowthBadge value={hoveredMonth.momGrowthPct} label="MoM" />
                  </div>
                  <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
                    <span className="text-emerald-400">
                      Sales: <strong>{fmt(hoveredMonth.sales)}</strong>
                    </span>
                    <span className="text-cyan-400">
                      Collections: <strong>{fmt(hoveredMonth.collections)}</strong>
                    </span>
                    <span className="text-amber-400">
                      Outflow: <strong>{fmt(hoveredMonth.totalOutflow)}</strong>
                    </span>
                    <span
                      className={
                        hoveredMonth.netProfit >= 0 ? "text-purple-400" : "text-rose-400"
                      }
                    >
                      Profit: <strong>{fmt(hoveredMonth.netProfit)}</strong>
                    </span>
                    {report.compareFiscalYear !== "NONE" && (
                      <span className="text-slate-300">
                        FY {report.compareFiscalYear}:{" "}
                        <strong>{fmt(hoveredMonth.compareSales)}</strong>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Month-by-Month Comparison Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Month-by-Month Breakdown (Apr – Mar)
              </h2>
              <span className="text-[11px] text-slate-400">
                FY {report.fiscalYear}
                {report.compareFiscalYear !== "NONE"
                  ? ` vs FY ${report.compareFiscalYear}`
                  : ""}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Month</th>
                    <th className="py-3 px-2 text-right">Inv #</th>
                    <th className="py-3 px-3 text-right">Sales (ex-GST)</th>
                    <th className="py-3 px-3 text-right">GST</th>
                    <th className="py-3 px-3 text-right">Gross Sales</th>
                    <th className="py-3 px-3 text-right">Collections</th>
                    <th className="py-3 px-3 text-right">Purchases</th>
                    <th className="py-3 px-3 text-right">Expenses</th>
                    <th className="py-3 px-3 text-right">Net Profit</th>
                    {report.compareFiscalYear !== "NONE" && (
                      <>
                        <th className="py-3 px-3 text-right">
                          FY {report.compareFiscalYear}
                        </th>
                        <th className="py-3 px-3 text-center">YoY %</th>
                      </>
                    )}
                    <th className="py-3 px-4 text-center">MoM %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {report.months.map((m) => {
                    const isBest =
                      report.summary.bestMonth?.label === m.fullLabel && m.sales > 0;
                    return (
                      <tr
                        key={m.fullLabel}
                        className={cn(
                          "hover:bg-slate-50 dark:hover:bg-slate-900/40",
                          isBest && "bg-emerald-500/5"
                        )}
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          <span>{m.fullLabel}</span>
                          {isBest && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[9px] font-bold uppercase">
                              Peak
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-slate-400">
                          {m.invoiceCount || "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-500 whitespace-nowrap">
                          {m.sales > 0 ? fmt(m.sales) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-400 whitespace-nowrap">
                          {m.tax > 0 ? fmt(m.tax) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {m.grossSales > 0 ? fmt(m.grossSales) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-cyan-400 whitespace-nowrap">
                          {m.collections > 0 ? fmt(m.collections) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-400 whitespace-nowrap">
                          {m.purchases > 0 ? fmt(m.purchases) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-amber-400 whitespace-nowrap">
                          {m.expenses > 0 ? fmt(m.expenses) : "—"}
                        </td>
                        <td
                          className={cn(
                            "py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap",
                            m.netProfit > 0
                              ? "text-emerald-400"
                              : m.netProfit < 0
                              ? "text-rose-400"
                              : "text-slate-500"
                          )}
                        >
                          {m.netProfit !== 0 ? fmt(m.netProfit) : "—"}
                        </td>
                        {report.compareFiscalYear !== "NONE" && (
                          <>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-400 whitespace-nowrap">
                              {m.compareSales > 0 ? fmt(m.compareSales) : "—"}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <GrowthBadge value={m.yoyGrowthPct} />
                            </td>
                          </>
                        )}
                        <td className="py-2.5 px-4 text-center">
                          <GrowthBadge value={m.momGrowthPct} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 font-bold font-mono text-xs">
                    <td className="py-3 px-4 uppercase text-slate-900 dark:text-white whitespace-nowrap">
                      FY {report.fiscalYear} Total
                    </td>
                    <td className="py-3 px-2 text-right text-slate-900 dark:text-white">
                      {report.summary.totalInvoices}
                    </td>
                    <td className="py-3 px-3 text-right text-emerald-400 whitespace-nowrap">
                      {fmt(report.summary.totalSales)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-400 whitespace-nowrap">
                      {fmt(report.summary.totalTax)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-900 dark:text-white whitespace-nowrap">
                      {fmt(report.summary.totalGrossSales)}
                    </td>
                    <td className="py-3 px-3 text-right text-cyan-400 whitespace-nowrap">
                      {fmt(report.summary.totalCollections)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-400 whitespace-nowrap">
                      {fmt(report.summary.totalPurchases)}
                    </td>
                    <td className="py-3 px-3 text-right text-amber-400 whitespace-nowrap">
                      {fmt(report.summary.totalExpenses)}
                    </td>
                    <td
                      className={cn(
                        "py-3 px-3 text-right whitespace-nowrap",
                        report.summary.totalNetProfit >= 0
                          ? "text-emerald-400"
                          : "text-rose-400"
                      )}
                    >
                      {fmt(report.summary.totalNetProfit)}
                    </td>
                    {report.compareFiscalYear !== "NONE" && (
                      <>
                        <td className="py-3 px-3 text-right text-slate-300 whitespace-nowrap">
                          {fmt(report.summary.compareTotalSales)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <GrowthBadge value={report.summary.yoySalesGrowthPct} />
                        </td>
                      </>
                    )}
                    <td className="py-3 px-4 text-center text-slate-500">—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function MonthlySalesReportPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-400">Loading Monthly Sales Report...</div>}>
      <MonthlySalesReportInner />
    </Suspense>
  );
}
