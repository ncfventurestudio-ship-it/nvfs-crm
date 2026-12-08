import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (user) {
    if (
      user.roleCode !== "SUPER_ADMIN" &&
      user.employee?.onboardingStatus &&
      user.employee.onboardingStatus !== "COMPLETED"
    ) {
      redirect("/app/profile");
    }
    redirect("/app/overview");
  }

  return <>{children}</>;
}
