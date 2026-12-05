import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { RbacService } from "@/services/rbac.service";
import { AttendanceService } from "@/services/attendance.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const attendanceActionSchema = z.object({
  action: z.enum(["CHECK_IN", "CHECK_OUT"]),
  workMode: z.enum(["ON_SITE", "REMOTE", "HYBRID"]).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const { searchParams } = new URL(req.url);
    const isOverview = searchParams.get("overview") === "true";
    const employeeId = searchParams.get("employeeId");
    const scope = searchParams.get("scope");
    const month = searchParams.get("month"); // e.g. "2026-09"

    const companyId = resolveAuthorizedOrgId(user);
    const isHrOrExec = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR", "COO", "CFO"].includes(user.roleCode);

    // Today's date at 00:00
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let myTodayRecord = null;
    if (user.employee) {
      myTodayRecord = await db.attendanceRecord.findUnique({
        where: {
          employeeId_date: {
            employeeId: user.employee.id,
            date: today,
          },
        },
      });
    }

    if (isOverview) {
      if (!isHrOrExec) {
        return errorResponse("Forbidden: Organization attendance overview requires HR or Executive access", "FORBIDDEN", 403);
      }
      const overview = await AttendanceService.getTodayOverview(companyId);
      return successResponse({
        ...overview,
        myTodayRecord,
      });
    }

    const whereClause: any = {
      employee: { organizationId: companyId },
    };

    if (employeeId && employeeId !== user.employee?.id) {
      const canView = await RbacService.canAccessEmployee(user, employeeId);
      if (!canView) {
        return errorResponse("Forbidden: You do not have permission to view this employee's attendance", "FORBIDDEN", 403);
      }
      whereClause.employeeId = employeeId;
    } else if (scope === "all" && isHrOrExec) {
      // Authorized org-wide attendance roster
    } else if (scope === "team" && ["DEPARTMENT_HEAD", "MANAGER", "TEAM_LEAD"].includes(user.roleCode) && user.employee) {
      if (user.roleCode === "DEPARTMENT_HEAD" && user.employee.departmentId) {
        whereClause.employee = { organizationId: companyId, departmentId: user.employee.departmentId };
      } else {
        const subs = await RbacService.getSubordinateIds(user.employee.id);
        whereClause.employeeId = { in: [user.employee.id, ...subs] };
      }
    } else if (user.employee) {
      // Standard default: own attendance only
      whereClause.employeeId = user.employee.id;
    } else {
      return errorResponse("Employee profile required", "BAD_REQUEST", 400);
    }

    if (month) {
      const [yearStr, monthStr] = month.split("-");
      const y = parseInt(yearStr, 10);
      const m = parseInt(monthStr, 10) - 1;
      if (!Number.isNaN(y) && !Number.isNaN(m)) {
        const startOfMonth = new Date(y, m, 1);
        const endOfMonth = new Date(y, m + 1, 0, 23, 59, 59);
        whereClause.date = { gte: startOfMonth, lte: endOfMonth };
      }
    }

    const records = await db.attendanceRecord.findMany({
      where: whereClause,
      take: 100,
      orderBy: { date: "desc" },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeNumber: true,
            designation: true,
            department: { select: { name: true, code: true } },
          },
        },
      },
    });

    return successResponse({ records, myTodayRecord });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Attendance GET Error]:", error);
    return errorResponse("Failed to retrieve attendance", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) {
      return errorResponse("Unauthorized: Employee profile required", "UNAUTHORIZED", 401);
    }

    const body = await req.json();
    const parse = attendanceActionSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    let record;
    if (parse.data.action === "CHECK_IN") {
      const roleCode = (user.roleCode || "").toUpperCase();
      const roleLevel = user.roleLevel || 10;
      const des = (user.employee?.designation || "").toLowerCase();
      const isExecutiveOrHrOrAdmin =
        roleLevel >= 40 ||
        ["SUPER_ADMIN", "ADMIN", "HR", "CHRO", "CEO", "COO", "CFO", "CIO", "CTO", "CMO", "DIRECTOR", "CHAIRPERSON", "VP"].includes(roleCode) ||
        (user.employee as any)?.workMode === "HYBRID" ||
        des.includes("chief") ||
        des.includes("officer") ||
        des.includes("admin") ||
        des.includes("human resources") ||
        des.includes("director");

      const resolvedWorkMode =
        parse.data.workMode || (isExecutiveOrHrOrAdmin ? "HYBRID" : ((user.employee as any)?.workMode || "ON_SITE"));

      record = await AttendanceService.recordCheckIn(user.employee.id, resolvedWorkMode);
    } else {
      record = await AttendanceService.recordCheckOut(user.employee.id);
    }

    return successResponse(record);
  } catch (error: any) {
    console.error("[Attendance POST Error]:", error);
    return errorResponse(error.message || "Attendance action failed", "BAD_REQUEST", 400);
  }
}
