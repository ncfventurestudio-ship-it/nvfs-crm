import { NextRequest } from "next/server";
import { getCurrentUser, isCrmAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { ClientService } from "@/services/client.service";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const updateClientSchema = z.object({
  name: z.string().min(2).optional(),
  industry: z.string().nullable().optional(),
  website: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  address: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  postalCode: z.string().nullable().optional(),
  taxId: z.string().nullable().optional(),
  status: z.enum(["LEAD", "PROSPECT", "ACTIVE", "INACTIVE", "CHURNED"]).optional(),
  tier: z.enum(["ENTERPRISE", "MID_MARKET", "SMB"]).optional(),
  ownerId: z.string().nullable().optional(),
  annualRevenue: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isCrmAuthorized(user, false)) {
      return errorResponse("Forbidden: CRM access required", "FORBIDDEN", 403);
    }

    const client360 = await ClientService.getClient360(id, user);
    return successResponse(client360);
  } catch (error: any) {
    console.error("[Client 360 GET Error]:", error);
    const status = error.message.includes("Access Denied") || error.message.includes("Unauthorized") ? 403 : 404;
    return errorResponse(error.message || "Failed to retrieve client profile", "NOT_FOUND", status);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isCrmAuthorized(user, true)) {
      return errorResponse("Forbidden: CRM write permission required", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = updateClientSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const updated = await ClientService.updateClient(id, user, parse.data as any);
    return successResponse(updated);
  } catch (error: any) {
    console.error("[Client Update Error]:", error);
    const status = error.message?.includes("Forbidden") || error.message?.includes("Unauthorized") ? 403 : 400;
    return errorResponse(error.message || "Failed to update client", "UPDATE_FAILED", status);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!ClientService.isExecutive(user)) {
      return errorResponse("Forbidden: Only executive leadership can delete client accounts", "FORBIDDEN", 403);
    }

    const userOrgId = resolveAuthorizedOrgId(user);
    const existing = await db.client.findUnique({
      where: { id },
      select: { id: true, organizationId: true, name: true },
    });

    if (!existing) {
      return errorResponse("Client not found", "NOT_FOUND", 404);
    }

    if (user.roleCode !== "SUPER_ADMIN" && existing.organizationId !== userOrgId) {
      return errorResponse("Forbidden: You cannot delete a client belonging to another organization", "FORBIDDEN", 403);
    }

    await db.client.delete({ where: { id } });
    return successResponse({ deleted: true, id });
  } catch (error: any) {
    console.error("[Client Delete Error]:", error);
    return errorResponse(error.message || "Failed to delete client", "DELETE_FAILED", 500);
  }
}
