import { NextRequest } from "next/server";
import { getCurrentUser, isOperationsAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { IssueService } from "@/services/issue.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const createIssueSchema = z.object({
  title: z.string().min(2, "Issue title is required"),
  description: z.string().min(3, "Description is required"),
  clientId: z.string().optional(),
  assignedToId: z.string().optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  dueDate: z.string().optional(),
  attachments: z.string().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = resolveAuthorizedOrgId(user);

    const { id } = await context.params;
    const op = await db.operation.findFirst({ where: { id, organizationId: orgId }, select: { id: true } });
    if (!op) return errorResponse("Operation not found", "NOT_FOUND", 404);

    const issues = await IssueService.list(user, { operationId: id });
    return successResponse(issues);
  } catch (error: any) {
    console.error("[Operation Issues GET Error]:", error);
    return errorResponse(error.message || "Failed to retrieve issues", "INTERNAL_ERROR", 500);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isOperationsAuthorized(user, true)) {
      return errorResponse("Forbidden: Operations write permission required", "FORBIDDEN", 403);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const { id } = await context.params;
    const op = await db.operation.findFirst({ where: { id, organizationId: orgId }, select: { id: true } });
    if (!op) return errorResponse("Operation not found", "NOT_FOUND", 404);
    const body = await req.json();
    const validated = createIssueSchema.parse(body);

    const issue = await IssueService.create(user, {
      ...validated,
      operationId: id,
    });

    return successResponse(issue, 201);
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return errorResponse(error.issues[0]?.message || "Validation failed", "VALIDATION_ERROR", 400, error.issues);
    }
    console.error("[Operation Issues POST Error]:", error);
    return errorResponse(error.message || "Failed to create issue", "INTERNAL_ERROR", 500);
  }
}
