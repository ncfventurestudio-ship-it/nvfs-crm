"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AccountsSettingsView } from "@/modules/accounts/components/accounts-settings-view";

function PreferencesInner() {
  const searchParams = useSearchParams();
  const section = searchParams.get("section");
  return <AccountsSettingsView activeTab={section === "locking" ? "locking" : "organization"} />;
}

export default function PreferencesSettingsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-slate-400">Loading Preferences...</div>}>
      <PreferencesInner />
    </Suspense>
  );
}
