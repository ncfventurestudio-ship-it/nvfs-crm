"use client";

import React from "react";
import { Calendar } from "lucide-react";
import type { FiscalYearOption } from "@/modules/accounts/lib/fiscal-year";

interface FiscalYearSelectProps {
  value: string;
  options: FiscalYearOption[];
  onChange: (fy: string) => void;
  prefix?: string;
}

export function FiscalYearSelect({
  value,
  options,
  onChange,
  prefix,
}: FiscalYearSelectProps) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0c101c] px-2.5 py-1.5">
      <Calendar className="h-3.5 w-3.5 text-slate-400" />
      {prefix && <span className="text-[11px] text-slate-400">{prefix}</span>}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none"
      >
        {options.map((opt) => (
          <option
            key={opt.value}
            value={opt.value}
            className="bg-white dark:bg-slate-900"
          >
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
