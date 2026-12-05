import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { HrJobService } from "@/services/hr-job.service";
import { z } from "zod";

const assignJobSchema = z.object({
  employeeId: z.string().min(1),
  title: z.string().trim().min(2).max(200),
  description: z.string().optional(),
  departmentId: z.string().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  dueDate: z.string().optional(),
  estimatedHours: z.number().min(0).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) {
      return errorResponse("Unauthenticated: Please log in", "UNAUTHORIZED", 401);
    }

    // Role verification
    const isHr =
      user.roleCode === "HR" ||
      user.roleCode === "SUPER_ADMIN" ||
      user.roleCode === "ADMIN" ||
      user.permissions?.includes("hr.employee.manage");

    if (!isHr) {
      return errorResponse(
        "Forbidden: Only authorized Human Resources (HR) personnel can assign jobs to employees.",
        "FORBIDDEN",
        403
      );
    }

    const body = await req.json();
    const parse = assignJobSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const orgId = user.activeCompany?.id || user.employee.organizationId;
    if (parse.data.departmentId) {
      const dept = await db.department.findFirst({
        where: { id: parse.data.departmentId, organizationId: orgId },
        select: { id: true },
      });
      if (!dept) {
        return errorResponse("Forbidden: Department does not belong to active organization", "FORBIDDEN", 403);
      }
    }

    const job = await HrJobService.assignJob(user, {
      ...parse.data,
      description: parse.data.description ?? "",
    });

    return successResponse(job, 201);
  } catch (error: any) {
    console.error("[POST HR Assign Job Error]:", error);
    const statusCode = error.message?.includes("Forbidden") ? 403 : 400;
    return errorResponse(error.message || "Failed to assign job", "ASSIGNMENT_ERROR", statusCode);
  }
}
