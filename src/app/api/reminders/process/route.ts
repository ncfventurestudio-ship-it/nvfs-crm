import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { ReminderEngineService } from "@/services/reminder-engine.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;

    const isCronAuthorized = Boolean(cronSecret && cronSecret.length >= 16 && authHeader === `Bearer ${cronSecret}`);
    if (isCronAuthorized) {
      const result = await ReminderEngineService.processReminders(undefined);
      return successResponse(result);
    }

    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }
    const adminRoles = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "COO", "CTO"];
    if (!adminRoles.includes(user.roleCode)) {
      return errorResponse("Forbidden: Admin privileges required to trigger reminder engine", "FORBIDDEN", 403);
    }

    const orgId = resolveAuthorizedOrgId(user);
    const result = await ReminderEngineService.processReminders(orgId);

    return successResponse(result);
  } catch (error: any) {
    console.error("[Reminder Process Route Error]:", error);
    return errorResponse(error.message || "Failed to execute reminder engine", "REMINDER_PROCESS_FAILED", 500);
  }
}
