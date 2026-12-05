import { NextRequest } from "next/server";
import { getCurrentUser, isCrmAuthorized } from "@/lib/auth";
import { LeadService } from "@/services/lead.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const createLeadSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  companyName: z.string().min(2, "Company name is required"),
  email: z.string().email("Valid email is required"),
  phone: z.string().optional(),
  jobTitle: z.string().optional(),
  source: z.enum(["WEBSITE", "REFERRAL", "COLD_OUTREACH", "CONFERENCE", "PARTNER"]).optional(),
  estimatedValue: z.number().optional(),
  ownerId: z.string().optional(),
  notes: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isCrmAuthorized(user, false)) {
      return errorResponse("Forbidden: CRM access required", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const filters = {
      status: searchParams.get("status") || undefined,
      source: searchParams.get("source") || undefined,
      ownerId: searchParams.get("ownerId") || undefined,
      search: searchParams.get("search") || undefined,
      datePreset: searchParams.get("datePreset") || undefined,
      startDate: searchParams.get("startDate") || undefined,
      endDate: searchParams.get("endDate") || undefined,
      scope: (searchParams.get("scope") as "my" | "all") || "all",
      page: searchParams.has("page") ? parseInt(searchParams.get("page")!, 10) : undefined,
      limit: searchParams.has("limit") ? parseInt(searchParams.get("limit")!, 10) : undefined,
      sortBy: searchParams.get("sortBy") || undefined,
      sortOrder: (searchParams.get("sortOrder") as "asc" | "desc") || undefined,
    };

    const result = await LeadService.getLeads(user, filters);
    return successResponse(
      { leads: result.leads },
      200,
      {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      } as any
    );
  } catch (error: any) {
    console.error("[Leads GET Error]:", error);
    return errorResponse(error.message || "Failed to retrieve leads", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isCrmAuthorized(user, true)) {
      return errorResponse("Forbidden: CRM write permission required", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = createLeadSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const lead = await LeadService.createLead(user, parse.data);
    return successResponse(lead, 201);
  } catch (error: any) {
    console.error("[Lead Create Error]:", error);
    return errorResponse(error.message || "Failed to capture lead", "LEAD_CREATE_FAILED", 400);
  }
}
