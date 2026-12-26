import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { parseMasterResponseXml } from "@/lib/tally-xml";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, sp.get("companyId"));
    const masterType = sp.get("masterType");

    const where: any = { organizationId: orgId };
    if (masterType && masterType !== "ALL") where.masterType = masterType;

    const items = await db.tallyMasterItem.findMany({
      where,
      orderBy: [{ masterType: "asc" }, { name: "asc" }],
    });

    return successResponse(items);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);

    if (body.action === "IMPORT_XML" && typeof body.xml === "string" && body.masterType) {
      const parsed = parseMasterResponseXml(body.xml, body.masterType);
      const r = await TallyService.importMasters(orgId, parsed);
      return successResponse(r, 200);
    }

    if (body.action === "SYNC_NOW") {
      const job = await TallyService.runSyncJob(orgId, user, {
        direction: body.direction || "MASTER_IMPORT",
        entityType: body.masterType === "STOCK_ITEM" ? "STOCK_ITEMS" : body.masterType === "VOUCHER_TYPE" ? "VOUCHER_TYPES" : "LEDGER_GROUPS",
        triggerType: "MANUAL",
      });
      return successResponse(job, 200);
    }

    if (!body.masterType || !body.name?.trim()) {
      return errorResponse("masterType and name are required", "BAD_REQUEST", 400);
    }

    const saved = await db.tallyMasterItem.upsert({
      where: {
        organizationId_masterType_name: {
          organizationId: orgId,
          masterType: body.masterType,
          name: body.name.trim(),
        },
      },
      update: {
        parentName: body.parentName ?? undefined,
        code: body.code ?? undefined,
        hsnSacCode: body.hsnSacCode ?? undefined,
        gstRate: body.gstRate !== undefined ? Number(body.gstRate) : undefined,
        unit: body.unit ?? undefined,
        openingQty: body.openingQty !== undefined ? Number(body.openingQty) : undefined,
        openingRate: body.openingRate !== undefined ? Number(body.openingRate) : undefined,
        openingValue: body.openingValue !== undefined ? Number(body.openingValue) : undefined,
        syncStatus: "PENDING",
      },
      create: {
        organizationId: orgId,
        masterType: body.masterType,
        name: body.name.trim(),
        parentName: body.parentName || null,
        code: body.code || null,
        hsnSacCode: body.hsnSacCode || null,
        gstRate: Number(body.gstRate || 0),
        unit: body.unit || null,
        openingQty: Number(body.openingQty || 0),
        openingRate: Number(body.openingRate || 0),
        openingValue: Number(body.openingValue || 0),
        syncStatus: "PENDING",
      },
    });
    return successResponse(saved, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
