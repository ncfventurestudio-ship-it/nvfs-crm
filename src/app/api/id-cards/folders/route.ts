import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { z } from "zod";

const createFolderSchema = z.object({
  name: z.string().trim().min(1, "Folder name is required").max(120),
  parentId: z.string().nullable().optional(),
  color: z.string().max(32).nullable().optional(),
  organizationId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const body = await req.json();
    const parse = createFolderSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const orgId = resolveAuthorizedOrgId(user, parse.data.organizationId || null);

    const folder = await IdCardDriveService.createFolder(orgId, user.id, {
      name: parse.data.name,
      parentId: parse.data.parentId || null,
      color: parse.data.color || "#2563eb",
    });

    return successResponse(folder, 201);
  } catch (error: unknown) {
    console.error("[ID Card Folder POST Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to create folder", "BAD_REQUEST", 400);
  }
}
