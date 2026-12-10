import React from "react";
import { Lock, ScanLine, ShieldAlert } from "lucide-react";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { isNareeMysqlConfigured, runWithDbTarget } from "@/lib/db";
import { verifyIdCardViewGrant } from "@/lib/id-card-view-session";
import { ProtectedIdCardViewer } from "@/modules/id-cards/protected-id-card-viewer";

export const dynamic = "force-dynamic";

function ClosedSessionView({
  title,
  message,
  isDisabled = false,
}: {
  title: string;
  message: string;
  isDisabled?: boolean;
}) {
  return (
    <div className="min-h-screen bg-[#070b16] text-slate-100 flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c1322] p-7 text-center shadow-2xl space-y-4">
        <div
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full border ${
            isDisabled
              ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
              : "bg-amber-500/15 border-amber-500/30 text-amber-400"
          }`}
        >
          {isDisabled ? <ShieldAlert className="h-7 w-7" /> : <Lock className="h-7 w-7" />}
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-bold text-white">{title}</h1>
          <p className="text-xs text-slate-400 leading-relaxed">{message}</p>
        </div>
        {!isDisabled && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-left text-xs text-slate-300 flex items-start gap-2.5">
            <ScanLine className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
            <span>
              Scan the employee&apos;s physical ID card barcode again to start a new 30-second viewing session.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export default async function PublicProtectedIdCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ grant?: string }>;
}) {
  const { token } = await params;
  const { grant } = await searchParams;
  const cleanToken = (token || "").trim();

  if (!cleanToken || !/^[a-zA-Z0-9_-]{6,64}$/.test(cleanToken)) {
    return (
      <ClosedSessionView
        title="Invalid ID Card Link"
        message="This barcode link is malformed or invalid."
        isDisabled
      />
    );
  }

  const verification = verifyIdCardViewGrant(cleanToken, grant);
  if (!verification.valid) {
    return (
      <ClosedSessionView
        title="ID Card Session Closed"
        message={
          verification.reason === "expired"
            ? "This 30-second ID card viewing session has expired for employee privacy."
            : "No active viewing session was found. Direct access to this page is restricted."
        }
      />
    );
  }

  let record = await runWithDbTarget(verification.dbTarget, () =>
    IdCardDriveService.getFileByShareToken(cleanToken)
  );
  if (!record && isNareeMysqlConfigured()) {
    const fallbackTarget = verification.dbTarget === "nfvs" ? "naree" : "nfvs";
    record = await runWithDbTarget(fallbackTarget, () =>
      IdCardDriveService.getFileByShareToken(cleanToken)
    ).catch(() => null);
  }

  if (!record) {
    return (
      <ClosedSessionView
        title="ID Card Not Found"
        message="No company ID card matches this barcode."
        isDisabled
      />
    );
  }

  if (!record.isPublicLinkEnabled) {
    return (
      <ClosedSessionView
        title="ID Card Link Disabled"
        message="This ID card barcode link has been paused or revoked by an administrator."
        isDisabled
      />
    );
  }

  return (
    <ProtectedIdCardViewer
      token={cleanToken}
      grant={grant!}
      initialRemainingSeconds={verification.remainingSeconds}
      title={record.title}
      fileKind={record.fileKind}
      mimeType={record.mimeType}
    />
  );
}
