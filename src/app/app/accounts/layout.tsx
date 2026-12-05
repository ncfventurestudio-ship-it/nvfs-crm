import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AccountsLayout } from "@/modules/accounts/components/accounts-layout";

export const dynamic = "force-dynamic";

export default async function AccountsModuleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (
    user &&
    user.roleCode !== "SUPER_ADMIN" &&
    user.employee?.onboardingStatus &&
    user.employee.onboardingStatus !== "COMPLETED"
  ) {
    redirect("/app/profile");
  }
  return <AccountsLayout>{children}</AccountsLayout>;
}
