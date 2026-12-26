import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { inferGroupCategory, parseLedgersResponseXml } from "@/lib/tally-xml";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, sp.get("companyId"));
    const category = sp.get("category");
    const search = sp.get("q")?.trim();

    const where: any = { organizationId: orgId };
    if (category && category !== "ALL") where.groupCategory = category;
    if (search) where.name = { contains: search };

    const [ledgers, crmAccounts, recentJobs] = await Promise.all([
      db.tallyLedger.findMany({
        where,
        include: { account: { select: { id: true, code: true, name: true, type: true, balance: true } } },
        orderBy: [{ parentGroup: "asc" }, { name: "asc" }],
      }),
      db.account.findMany({
        where: { organizationId: orgId },
        select: { id: true, code: true, name: true, type: true, balance: true },
        orderBy: { code: "asc" },
      }),
      db.tallySyncJob.findMany({
        where: { organizationId: orgId, entityType: { in: ["LEDGERS", "LEDGER_GROUPS", "STOCK_ITEMS", "VOUCHER_TYPES", "ALL"] } },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ]);

    return successResponse({ ledgers, crmAccounts, recentJobs, permissions });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);

    // Action 1: Seed/stage CRM Chart of Accounts & products into Tally masters
    if (body.action === "SEED_FROM_CRM") {
      const result = await TallyService.seedMastersFromCrm(orgId);
      return successResponse(result, 200);
    }

    // Action 2: Import TallyPrime XML payload directly
    if (body.action === "IMPORT_XML" && typeof body.xml === "string") {
      const parsed = parseLedgersResponseXml(body.xml);
      const result = await TallyService.importLedgers(orgId, parsed);
      return successResponse(result, 200);
    }

    // Action 3: Trigger live sync from TallyPrime
    if (body.action === "SYNC_NOW") {
      const job = await TallyService.runSyncJob(orgId, user, {
        direction: body.direction || "BIDIRECTIONAL",
        entityType: "LEDGERS",
        triggerType: "MANUAL",
      });
      return successResponse(job, 200);
    }

    // Default: create/update a single ledger entry
    if (!body.name?.trim()) return errorResponse("Ledger name is required", "BAD_REQUEST", 400);
    const parentGroup = body.parentGroup?.trim() || "Primary";
    const ledger = await db.tallyLedger.upsert({
      where: { organizationId_name: { organizationId: orgId, name: body.name.trim() } },
      update: {
        parentGroup,
        groupCategory: body.groupCategory || inferGroupCategory(parentGroup),
        accountId: body.accountId || null,
        openingBalance: Number(body.openingBalance || 0),
        closingBalance: Number(body.closingBalance ?? body.openingBalance ?? 0),
        balanceType: body.balanceType === "CR" ? "CR" : "DR",
        gstin: body.gstin || null,
        state: body.state || null,
        isBillWise: Boolean(body.isBillWise),
        syncStatus: "PENDING",
      },
      create: {
        organizationId: orgId,
        name: body.name.trim(),
        parentGroup,
        groupCategory: body.groupCategory || inferGroupCategory(parentGroup),
        accountId: body.accountId || null,
        openingBalance: Number(body.openingBalance || 0),
        closingBalance: Number(body.closingBalance ?? body.openingBalance ?? 0),
        balanceType: body.balanceType === "CR" ? "CR" : "DR",
        gstin: body.gstin || null,
        state: body.state || null,
        isBillWise: Boolean(body.isBillWise),
        syncStatus: "PENDING",
      },
    });
    return successResponse(ledger, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
