"use client";

export interface CrmEmployeeOption {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  designation?: string | null;
  departmentId?: string | null;
  organizationId?: string;
  managerId?: string | null;
  department?: { id?: string; name: string; code?: string } | null;
  organization?: { id: string; name: string; code: string } | null;
  user?: { email?: string; role?: { code?: string; name?: string; level?: number } | null } | null;
  isFree?: boolean;
  isCrossCompany?: boolean;
  borrowedFromOrgName?: string | null;
  borrowedUntil?: string | null;
}

export interface CrmClientOption {
  id: string;
  name: string;
  code: string;
  tier?: string;
  status?: string;
}

interface CacheItem<T> {
  data: T;
  cachedAt: number;
}

const CACHE_TTL_MS = 60 * 1000; // 60 seconds fresh cache on client per org

const employeesCache = new Map<string, CacheItem<CrmEmployeeOption[]>>();
const inFlightEmployees = new Map<string, Promise<CrmEmployeeOption[]>>();

const clientsCache = new Map<string, CacheItem<CrmClientOption[]>>();
const inFlightClients = new Map<string, Promise<CrmClientOption[]>>();

/**
 * Retrieves CRM employee options with per-org client caching and concurrent deduplication.
 */
export async function fetchCrmEmployees(organizationId?: string): Promise<CrmEmployeeOption[]> {
  const key = organizationId || "__active__";
  const now = Date.now();
  const cached = employeesCache.get(key);
  if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const existing = inFlightEmployees.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const url = organizationId
        ? `/api/employees?limit=200&lite=true&organizationId=${encodeURIComponent(organizationId)}`
        : "/api/employees?limit=200&lite=true";
      const res = await fetch(url, {
        headers: organizationId ? { "x-company-id": organizationId } : {},
      });
      if (!res.ok) return [];
      const json = await res.json();
      const list: CrmEmployeeOption[] = json.data?.employees || [];
      employeesCache.set(key, { data: list, cachedAt: Date.now() });
      return list;
    } catch (err) {
      console.error("[CrmCache] Failed to fetch employees:", err);
      return [];
    } finally {
      inFlightEmployees.delete(key);
    }
  })();

  inFlightEmployees.set(key, promise);
  return promise;
}

/**
 * Retrieves CRM client options with per-org client caching and concurrent deduplication.
 */
export async function fetchCrmClients(organizationId?: string): Promise<CrmClientOption[]> {
  const key = organizationId || "__active__";
  const now = Date.now();
  const cached = clientsCache.get(key);
  if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const existing = inFlightClients.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch("/api/crm/clients?limit=200&lite=true", {
        headers: organizationId ? { "x-company-id": organizationId } : {},
      });
      if (!res.ok) return [];
      const json = await res.json();
      const list: CrmClientOption[] = json.data?.clients || [];
      clientsCache.set(key, { data: list, cachedAt: Date.now() });
      return list;
    } catch (err) {
      console.error("[CrmCache] Failed to fetch clients:", err);
      return [];
    } finally {
      inFlightClients.delete(key);
    }
  })();

  inFlightClients.set(key, promise);
  return promise;
}

/**
 * Invalidates the client-side dropdown caches (e.g. after adding a new client or employee).
 */
export function invalidateClientCrmCache(type?: "employees" | "clients") {
  if (!type || type === "employees") {
    employeesCache.clear();
    inFlightEmployees.clear();
  }
  if (!type || type === "clients") {
    clientsCache.clear();
    inFlightClients.clear();
  }
}
