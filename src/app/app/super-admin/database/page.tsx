import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { DatabaseResilienceView } from "@/modules/super-admin/database-resilience-view";

export const dynamic = "force-dynamic";

export default async function SuperAdminDatabasePage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  return <DatabaseResilienceView />;
}
