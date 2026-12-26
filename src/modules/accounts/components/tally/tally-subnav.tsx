"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ArrowLeftRight,
  FileScan,
  BookOpenCheck,
  FileSpreadsheet,
  Plug,
  RefreshCw,
  Scale,
  HardDriveDownload,
  FileBarChart,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ACCOUNTS_INTERNAL_TABS = [
  { label: "Overview", href: "/app/accounts", icon: LayoutDashboard, exact: true },
  { label: "Transactions", href: "/app/accounts/banking/transactions", icon: ArrowLeftRight },
  { label: "Invoices", href: "/app/accounts/tally/invoices", icon: FileScan },
  { label: "Ledgers", href: "/app/accounts/tally/ledgers", icon: BookOpenCheck },
  { label: "Vouchers", href: "/app/accounts/tally/vouchers", icon: FileSpreadsheet },
  { label: "Tally Integration", href: "/app/accounts/tally", icon: Plug, exact: true },
  { label: "Synchronization", href: "/app/accounts/tally/sync", icon: RefreshCw },
  { label: "GST & Reconciliation", href: "/app/accounts/tally/gst-reconciliation", icon: Scale },
  { label: "Backup Manager", href: "/app/accounts/tally/backups", icon: HardDriveDownload },
  { label: "Reports", href: "/app/accounts/reports", icon: FileBarChart },
];

export function TallySubnav({ companyName }: { companyName?: string | null }) {
  const pathname = usePathname() || "";

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-2 shadow-xs">
      <div className="flex items-center gap-1 overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300 dark:scrollbar-thumb-slate-700 pb-0.5">
        {ACCOUNTS_INTERNAL_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors",
                active
                  ? "bg-blue-600 text-white shadow-xs font-semibold"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
        {companyName && (
          <span className="ml-auto hidden xl:inline-flex items-center px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            {companyName}
          </span>
        )}
      </div>
    </div>
  );
}
