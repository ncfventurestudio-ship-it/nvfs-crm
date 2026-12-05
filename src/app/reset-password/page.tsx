"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ShieldCheck,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ArrowRight,
  KeyRound,
  ArrowLeft,
} from "lucide-react";
import { validateHighSecurityPassword } from "@/lib/password-policy";

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get("token") || "";

  const [verifying, setVerifying] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [accountMeta, setAccountMeta] = useState<{
    maskedEmail: string;
    employeeName: string;
    companyName: string;
  } | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resetSuccessEmail, setResetSuccessEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function verifyToken() {
      if (!token) {
        if (active) {
          setTokenValid(false);
          setTokenError("Missing password reset token. Please use the link from your email.");
          setVerifying(false);
        }
        return;
      }

      try {
        const res = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`);
        const json = await res.json();
        if (!active) return;

        if (!res.ok || !json.success) {
          setTokenValid(false);
          setTokenError(json.error?.message || "This password reset link is invalid or has expired.");
        } else {
          setTokenValid(true);
          setAccountMeta({
            maskedEmail: json.data.maskedEmail,
            employeeName: json.data.employeeName,
            companyName: json.data.companyName,
          });
        }
      } catch {
        if (active) {
          setTokenValid(false);
          setTokenError("Unable to verify reset link. Please try again.");
        }
      } finally {
        if (active) setVerifying(false);
      }
    }

    verifyToken();
    return () => {
      active = false;
    };
  }, [token]);

  const policy = validateHighSecurityPassword(newPassword);
  const passwordsMatch =
    newPassword.length > 0 && confirmPassword.length > 0 && newPassword === confirmPassword;
  const canSubmit = policy.valid && passwordsMatch && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!policy.valid) {
      setSubmitError(policy.firstError || "Password does not meet all security protocols.");
      return;
    }
    if (!passwordsMatch) {
      setSubmitError("New Password and Confirm New Password do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          newPassword,
          confirmPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to update password.");
      }

      setResetSuccessEmail(json.data?.email || "");
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center bg-[#070b16] p-4 sm:p-6 text-slate-100 selection:bg-blue-600 selection:text-white">
      {/* Ambient glows */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-blue-600/15 blur-[130px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-indigo-600/10 blur-[130px]" />
      </div>

      <div className="relative z-10 w-full max-w-2xl rounded-2xl border border-[#1e3258] bg-[#0c1322]/95 p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#16233d] pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">
                Reset Your CRM Password
              </h1>
              <p className="text-xs text-slate-400">
                High-Security Enterprise Credential Recovery
              </p>
            </div>
          </div>

          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>

        {verifying ? (
          <div className="py-12 text-center space-y-3">
            <div className="mx-auto h-8 w-8 rounded-full border-2 border-blue-500/30 border-t-blue-500 animate-spin" />
            <p className="text-xs text-slate-400">Verifying encrypted password reset link...</p>
          </div>
        ) : resetSuccessEmail !== null ? (
          <div className="py-6 text-center space-y-5 animate-in fade-in">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-white">Password Updated Successfully!</h2>
              <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
                Your new high-security password is now active. All previous sessions have been terminated for security. You can now sign in with your new credentials.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                router.push(
                  resetSuccessEmail
                    ? `/login?email=${encodeURIComponent(resetSuccessEmail)}`
                    : "/login"
                )
              }
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500 transition-all cursor-pointer"
            >
              <span>Sign In with New Password</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : !tokenValid ? (
          <div className="py-8 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-white">Reset Link Invalid or Expired</h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {tokenError || "This password reset link can no longer be used."}
              </p>
            </div>
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-5 py-2.5 text-xs font-semibold text-white transition-colors"
            >
              <span>Return to Login &amp; Request New Link</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Verified Account Badge */}
            {accountMeta && (
              <div className="rounded-xl border border-blue-500/25 bg-[#0a1020] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-slate-400">Resetting password for: </span>
                  <strong className="text-white">{accountMeta.employeeName}</strong>{" "}
                  <span className="font-mono text-blue-400">({accountMeta.maskedEmail})</span>
                </div>
                <span className="rounded-full bg-blue-500/15 border border-blue-500/30 px-2.5 py-0.5 text-[10px] font-semibold text-blue-300">
                  {accountMeta.companyName}
                </span>
              </div>
            )}

            {submitError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            {/* Two Columns: New Password & Confirm New Password */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Column 1: New Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="new-password"
                  className="block text-xs font-semibold text-slate-200"
                >
                  New Password <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400">
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    id="new-password"
                    type={showNewPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter strong password"
                    className="flex h-10 w-full rounded-xl border border-[#1e3258] bg-[#070b16] pl-9 pr-10 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Column 2: Confirm New Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="confirm-password"
                  className="block text-xs font-semibold text-slate-200"
                >
                  Confirm New Password <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400">
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    id="confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="flex h-10 w-full rounded-xl border border-[#1e3258] bg-[#070b16] pl-9 pr-10 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                  >
                    {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {confirmPassword.length > 0 && (
                  <p
                    className={`text-[11px] flex items-center gap-1 pt-0.5 ${
                      passwordsMatch ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {passwordsMatch ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Passwords match</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3 w-3" />
                        <span>Passwords do not match</span>
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* High-Security Password Protocol Checklist */}
            <div className="rounded-xl border border-[#16233d] bg-[#070b16]/90 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-blue-400" />
                  <span>High-Security Password Protocols</span>
                </span>
                <span
                  className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded ${
                    policy.strengthLabel === "Very Strong" || policy.strengthLabel === "Strong"
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : policy.strengthLabel === "Fair"
                      ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  Strength: {policy.strengthLabel}
                </span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    policy.valid
                      ? "bg-emerald-500"
                      : policy.score >= 60
                      ? "bg-amber-500"
                      : "bg-rose-500"
                  }`}
                  style={{ width: `${newPassword.length === 0 ? 0 : policy.score}%` }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {policy.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`flex items-center gap-2 text-[11px] ${
                      rule.passed ? "text-emerald-400" : "text-slate-400"
                    }`}
                  >
                    {rule.passed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                    )}
                    <span>{rule.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={!canSubmit}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-sm font-semibold text-white shadow-lg shadow-blue-600/30 transition-all hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting ? (
                <>
                  <span className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  <span>Updating Password...</span>
                </>
              ) : (
                <>
                  <span>Update Password &amp; Continue to Login</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#070b16] flex items-center justify-center text-xs text-slate-400">
          Loading password recovery...
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
