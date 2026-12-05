"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/providers/auth-provider";
import { EmployeeProfileDossier } from "@/modules/hr/employee-profile-dossier";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export default function MyProfilePage() {
  const { user: currentUser, refreshUser } = useAuth();
  const router = useRouter();
  const [employeeData, setEmployeeData] = useState<any>(null);
  const [completion, setCompletion] = useState<any>(null);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      // Fetch logged-in user's profile dossier
      const profileRes = await fetch("/api/profile");
      const profileJson = await profileRes.json();

      if (!profileRes.ok || !profileJson.success) {
        throw new Error(profileJson.error?.message || "Failed to load employee profile");
      }

      setEmployeeData(profileJson.data.employee);
      setCompletion(profileJson.data.completion);

      // Fetch departments & managers for selection dropdowns
      const [deptRes, empRes] = await Promise.all([
        fetch("/api/hr/departments").then((r) => r.json()).catch(() => ({ success: false })),
        fetch("/api/employees?lite=true&limit=150").then((r) => r.json()).catch(() => ({ success: false })),
      ]);

      if (deptRes?.success && deptRes.data) {
        setDepartments(deptRes.data);
      }
      if (empRes?.success && empRes.data) {
        const empList = Array.isArray(empRes.data) ? empRes.data : empRes.data.employees || [];
        setManagers(empList);
      }
    } catch (err: any) {
      setError(err.message || "Error loading profile");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const handleCheckApprovalStatus = async () => {
    try {
      setCheckingStatus(true);
      await refreshUser();
      const profileRes = await fetch("/api/profile");
      const profileJson = await profileRes.json();
      if (profileRes.ok && profileJson.success) {
        const updatedEmp = profileJson.data.employee;
        setEmployeeData(updatedEmp);
        setCompletion(profileJson.data.completion);
        if (updatedEmp?.onboardingStatus === "COMPLETED") {
          const desig = (updatedEmp.designation || "").toLowerCase();
          const dest =
            desig.includes("accountant") || desig.includes("accounts")
              ? "/app/accounts"
              : "/app/overview";
          router.push(dest);
          router.refresh();
        }
      }
    } finally {
      setCheckingStatus(false);
    }
  };

  if (loading && !employeeData) {
    return <LoadingState message="Loading Your Corporate Profile & Completion Dossier..." />;
  }

  if (error || !employeeData) {
    return (
      <div className="space-y-4 max-w-2xl mx-auto py-12">
        <ErrorState
          title="Profile Unavailable"
          message={error || "Your employee profile could not be initialized."}
        />
      </div>
    );
  }

  const score = completion?.totalScore ?? employeeData.profileCompletion ?? 20;
  const onboardingStatus = employeeData.onboardingStatus || "COMPLETED";
  const isOnboardingLocked =
    currentUser?.roleCode !== "SUPER_ADMIN" && onboardingStatus !== "COMPLETED";

  const targetDashboard = (() => {
    const desig = (employeeData.designation || "").toLowerCase();
    if (desig.includes("accountant") || desig.includes("accounts")) return "/app/accounts";
    return "/app/overview";
  })();

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!isOnboardingLocked ? (
          <Link
            href={targetDashboard}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Return to Workspace Overview</span>
          </Link>
        ) : (
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-400">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Step 1: Complete &amp; Save Profile → Step 2: HR Acceptance &amp; Approval</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Badge
            variant={score >= 80 ? "success" : score >= 50 ? "gold" : "warning"}
            size="sm"
            className="font-mono text-xs px-2.5 py-0.5"
          >
            Profile Completion: {score}%
          </Badge>
          {onboardingStatus === "COMPLETED" ? (
            <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-500">
              <CheckCircle2 className="h-3.5 w-3.5" /> Approved &amp; Active
            </span>
          ) : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION" ? (
            <span className="flex items-center gap-1 text-[11px] text-purple-400 font-medium">
              <Clock className="h-3.5 w-3.5" /> Waiting for HR Approval
            </span>
          ) : (
            <span className="text-[11px] text-amber-500 font-medium">
              Fill required profile sections &amp; click Save
            </span>
          )}
        </div>
      </div>

      {/* Onboarding Lifecycle Banner for Unapproved Employees */}
      {isOnboardingLocked && (
        <div
          className={`rounded-2xl border p-5 shadow-lg space-y-3 ${
            onboardingStatus === "REJECTED"
              ? "border-rose-500/40 bg-rose-950/30 text-rose-100"
              : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION"
              ? "border-purple-500/40 bg-purple-950/30 text-purple-100"
              : "border-blue-500/40 bg-blue-950/30 text-blue-100"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  onboardingStatus === "REJECTED"
                    ? "bg-rose-500/20 border-rose-500/40 text-rose-300"
                    : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION"
                    ? "bg-purple-500/20 border-purple-500/40 text-purple-300"
                    : "bg-blue-500/20 border-blue-500/40 text-blue-300"
                }`}
              >
                {onboardingStatus === "REJECTED" ? (
                  <AlertTriangle className="h-5 w-5" />
                ) : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION" ? (
                  <Clock className="h-5 w-5" />
                ) : (
                  <Sparkles className="h-5 w-5" />
                )}
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-white">
                  {onboardingStatus === "REJECTED"
                    ? "HR Requested Profile Updates"
                    : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION"
                    ? "Profile Saved & Submitted to HR Panel"
                    : "Welcome! Complete Your Profile Before Accessing the Dashboard"}
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed max-w-3xl">
                  {onboardingStatus === "REJECTED"
                    ? `HR reviewed your submission and requested updates: "${employeeData.approvalNotes || "Please review and complete your profile details."}" Update your details below and click Save.`
                    : onboardingStatus === "PENDING_APPROVAL" || onboardingStatus === "PENDING_VERIFICATION"
                    ? "All your submitted details are now visible in the HR panel. Once HR reviews and clicks Accept & Approve, your full dashboard and employee panel will unlock."
                    : "Please fill out your appropriate employee profile details (Personal Information, Contact & Address, Emergency Contact, Bank/Payroll, Education) and click Save. Once saved, HR will review and approve your account."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="outline"
                onClick={handleCheckApprovalStatus}
                isLoading={checkingStatus}
                className="border-slate-600 bg-slate-900/80 text-xs text-white hover:bg-slate-800 gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Check Approval Status</span>
                <ArrowRight className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </div>
      )}

      <EmployeeProfileDossier
        initialEmployee={employeeData}
        initialCompletion={completion}
        departments={departments}
        managers={managers}
        currentUser={currentUser}
        onRefresh={async () => {
          await refreshUser();
          await loadData();
        }}
      />
    </div>
  );
}
