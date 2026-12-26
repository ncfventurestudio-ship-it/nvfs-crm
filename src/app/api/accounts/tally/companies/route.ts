import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const mappings = await db.tallyCompanyMapping.findMany({
      where: { organizationId: orgId },
      orderBy: [{ isDefault: "desc" }, { tallyCompanyName: "asc" }],
    });
    return successResponse(mappings);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, body.companyId);
    const saved = await TallyService.upsertCompanyMapping(orgId, user, body);
    return successResponse(saved, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, body.companyId);
    if (body.id && body.isDefault) {
      const existing = await db.tallyCompanyMapping.findFirst({
        where: { id: body.id, organizationId: orgId },
      });
      if (!existing) return errorResponse("Mapping not found", "NOT_FOUND", 404);
      await db.tallyCompanyMapping.updateMany({ where: { organizationId: orgId }, data: { isDefault: false } });
      const updated = await db.tallyCompanyMapping.update({
        where: { id: existing.id },
        data: { isDefault: true, isActive: body.isActive ?? existing.isActive },
      });
      return successResponse(updated);
    }
    const saved = await TallyService.upsertCompanyMapping(orgId, user, body);
    return successResponse(saved);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const id = sp.get("id");
    if (!id) return errorResponse("Mapping id is required", "BAD_REQUEST", 400);
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, sp.get("companyId"));
    const existing = await db.tallyCompanyMapping.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Mapping not found in active company", "NOT_FOUND", 404);
    await db.tallyCompanyMapping.delete({ where: { id: existing.id } });
    return successResponse({ deleted: true, id: existing.id });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
