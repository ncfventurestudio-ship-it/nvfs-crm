import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { EmailService } from "@/services/email.service";
import { z } from "zod";

const inviteSchema = z.object({
  candidateEmail: z.string().email(),
  candidateName: z.string().trim().max(120).optional(),
  companyName: z.string().trim().max(150).optional(),
  organizationId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Administrative privileges required", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const requestedOrgId = searchParams.get("organizationId") || req.headers.get("x-company-id");
    const targetOrgId = resolveAuthorizedOrgId(user, requestedOrgId);

    const status = searchParams.get("status") || undefined;
    const search = searchParams.get("search") || "";

    const where: any = { organizationId: targetOrgId };
    if (status && status !== "ALL") {
      where.status = status;
    }
    if (search) {
      where.OR = [
        { firstName: { contains: search } },
        { lastName: { contains: search } },
        { email: { contains: search } },
        { phone: { contains: search } },
        { aadhaarNumber: { contains: search } },
      ];
    }

    const submissions = await db.preOnboardingSubmission.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        organization: {
          select: { id: true, name: true, code: true },
        },
      },
    });

    return successResponse(submissions);
  } catch (err: any) {
    if (err instanceof TenantIsolationError) {
      return errorResponse(err.message, "FORBIDDEN", 403);
    }
    console.warn("[GET Pre-Onboarding Submissions Warning]:", err.message);
    return errorResponse("Failed to load pre-onboarding queue", "INTERNAL_ERROR", 500);
  }
}

/**
 * HR endpoint to dispatch an onboarding form invite directly to a candidate's email
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Administrative privileges required", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = inviteSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const targetOrgId = resolveAuthorizedOrgId(user, parse.data.organizationId || req.headers.get("x-company-id"));
    const org = await db.organization.findUnique({ where: { id: targetOrgId }, select: { id: true, name: true, code: true } });

    const appBaseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://nfventurestudio.netlify.app").replace(/\/+$/, "");
    // Construct target onboarding URL strictly using server-controlled app origin (prevent phishing URL injection)
    const orgQuery = (org?.code || "").toUpperCase() === "NAREE" ? "NF" : "NFVS";
    const targetUrl = `${appBaseUrl}/onboard?org=${orgQuery}`;
    const effectiveCompanyName = parse.data.companyName || org?.name || "Naree Foundation & NFVS";

    const emailResult = await EmailService.sendPreOnboardingInvite({
      candidateEmail: parse.data.candidateEmail.trim(),
      candidateName: parse.data.candidateName,
      companyName: effectiveCompanyName,
      formUrl: targetUrl,
    });

    return successResponse({
      success: true,
      emailResult,
      message: `Pre-onboarding form link successfully forwarded to ${parse.data.candidateEmail}`,
    });
  } catch (err: any) {
    if (err instanceof TenantIsolationError) {
      return errorResponse(err.message, "FORBIDDEN", 403);
    }
    console.error("[Dispatch Form Invite Error]:", err);
    return errorResponse("Failed to dispatch form invite", "INTERNAL_ERROR", 500);
  }
}
