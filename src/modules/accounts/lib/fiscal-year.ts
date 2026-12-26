export interface FiscalYearOption {
  value: string; // e.g. "2026-27"
  label: string; // e.g. "FY 2026-27"
  startDate: string; // e.g. "2026-04-01"
  endDate: string; // e.g. "2027-03-31"
}

export function getFyStartYear(date: Date = new Date()): number {
  return date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
}

export function formatFyValue(startYear: number): string {
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

export function parseFyStartYear(fyParam?: string | null, fallback?: number): number {
  const defaultYear = fallback ?? getFyStartYear();
  if (fyParam && /^\d{4}-\d{2}$/.test(fyParam)) {
    const parsed = Number(fyParam.slice(0, 4));
    if (Number.isFinite(parsed) && parsed >= 2000 && parsed <= 2100) {
      return parsed;
    }
  }
  return defaultYear;
}

export function getFyDateRange(fyParam?: string | null) {
  const startYear = parseFyStartYear(fyParam);
  const startDate = `${startYear}-04-01`;
  const endDate = `${startYear + 1}-03-31`;
  return {
    startYear,
    fiscalYear: formatFyValue(startYear),
    startDate,
    endDate,
    start: new Date(`${startDate}T00:00:00.000Z`),
    end: new Date(`${endDate}T23:59:59.999Z`),
  };
}

export function buildAvailableFiscalYears(
  rawDates: Array<Date | string | null | undefined>,
  minHistoryYears = 4
): FiscalYearOption[] {
  const current = getFyStartYear();
  const years = new Set<number>();
  for (let i = 0; i <= minHistoryYears; i++) {
    years.add(current - i);
  }
  for (const raw of rawDates) {
    if (!raw) continue;
    const d = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      years.add(getFyStartYear(d));
    }
  }
  return Array.from(years)
    .sort((a, b) => b - a)
    .map((yr) => ({
      value: formatFyValue(yr),
      label: `FY ${formatFyValue(yr)}`,
      startDate: `${yr}-04-01`,
      endDate: `${yr + 1}-03-31`,
    }));
}
