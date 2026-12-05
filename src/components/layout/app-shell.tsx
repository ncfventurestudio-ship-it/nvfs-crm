"use client";

import React, { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { SystemRoleCode, AuthenticatedUser } from "@/types";
import { AuthProvider, useAuth } from "@/components/providers/auth-provider";
import { LogOut, ShieldCheck, UserCheck } from "lucide-react";

export interface AppShellProps {
  children: React.ReactNode;
  userRole?: SystemRoleCode;
  initialUser?: AuthenticatedUser | null;
}

function AppShellContent({
  children,
  initialUser,
}: {
  children: React.ReactNode;
  initialUser?: AuthenticatedUser | null;
}) {
  const [currentRole, setCurrentRole] = useState<SystemRoleCode>(
    initialUser?.roleCode || "SUPER_ADMIN"
  );
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useAuth();
  const effectiveUser = user || initialUser;

  const isOnboardingLocked = Boolean(
    effectiveUser &&
      effectiveUser.roleCode !== "SUPER_ADMIN" &&
      effectiveUser.employee?.onboardingStatus &&
      effectiveUser.employee.onboardingStatus !== "COMPLETED"
  );

  useEffect(() => {
    if (isOnboardingLocked && pathname !== "/app/profile") {
      router.replace("/app/profile");
    }
  }, [isOnboardingLocked, pathname, router]);

  const handleSignOut = async () => {
    try {
      setIsLoggingOut(true);
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } catch {
      router.push("/login");
    } finally {
      setIsLoggingOut(false);
    }
  };

  if (isOnboardingLocked) {
    if (pathname !== "/app/profile") {
      return (
        <div className="flex h-screen w-full items-center justify-center bg-[#090d16] text-slate-200 p-6">
          <div className="max-w-md w-full rounded-2xl border border-blue-500/30 bg-slate-900/90 p-6 text-center space-y-3 shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-400">
              <UserCheck className="h-6 w-6 animate-pulse" />
            </div>
            <h2 className="text-base font-bold text-white">Employee Onboarding Required</h2>
            <p className="text-xs text-slate-400">
              Redirecting you to the Employee Profile Filling Section. Dashboard access unlocks once HR accepts and approves your profile.
            </p>
          </div>
        </div>
      );
    }

    const companyName =
      effectiveUser?.activeCompany?.name ||
      effectiveUser?.employee?.organizationName ||
      "Enterprise CRM";
    const empName = effectiveUser?.employee
      ? `${effectiveUser.employee.firstName} ${effectiveUser.employee.lastName}`
      : effectiveUser?.email || "New Employee";

    return (
      <div className="flex min-h-screen w-full flex-col bg-slate-50 dark:bg-[#0b0f17] text-slate-900 dark:text-slate-100">
        <header className="sticky top-0 z-20 flex h-14 w-full items-center justify-between border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#090d16]/95 px-6 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/15 border border-blue-500/30 text-blue-500">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                {companyName}
              </div>
              <div className="text-[10px] font-mono text-amber-500 uppercase tracking-wider font-semibold">
                Employee Profile Onboarding &bull; Pending HR Approval
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-right">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {empName}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {effectiveUser?.employee?.employeeNumber || effectiveUser?.email}
              </div>
            </div>
            <button
              onClick={handleSignOut}
              disabled={isLoggingOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-500 hover:bg-rose-500/20 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{isLoggingOut ? "Signing out..." : "Sign Out"}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-7xl space-y-6">{children}</div>
        </main>
      </div>
    );
  }

  const isAccountsModule = pathname?.startsWith("/app/accounts");
  if (isAccountsModule) {
    return <>{children}</>;
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 dark:bg-[#0b0f17] text-slate-900 dark:text-slate-100">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header
          currentRole={currentRole as any}
          onRoleChange={(role) => setCurrentRole(role as any)}
        />
        <main className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-7xl space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function AppShell({ children, initialUser }: AppShellProps) {
  return (
    <AuthProvider initialUser={initialUser || null}>
      <AppShellContent initialUser={initialUser}>{children}</AppShellContent>
    </AuthProvider>
  );
}
