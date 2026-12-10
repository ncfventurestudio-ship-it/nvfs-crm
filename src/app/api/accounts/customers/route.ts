import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { AccountsStore } from "@/lib/accounts-store";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getCustomers(orgId));
      return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
    }

    try {
      const customers = await db.client.findMany({
        where: { organizationId: orgId },
        include: {
          invoices: {
            where: { invoiceType: "SALES" },
            select: { total: true, paidAmount: true, balance: true, status: true, dueDate: true },
          },
          payments: {
            select: { amount: true, paymentDate: true },
          },
        },
        orderBy: { name: "asc" },
      });

      const now = new Date();

      const profiles = customers.map((c) => {
        let totalInvoiced = 0;
        let totalPaid = 0;
        let outstanding = 0;
        let overdue = 0;

        for (const inv of c.invoices) {
          if (inv.status === "CANCELLED") continue;
          totalInvoiced += inv.total;
          totalPaid += inv.paidAmount;
          outstanding += inv.balance;
          if (new Date(inv.dueDate) < now && inv.balance > 0) {
            overdue += inv.balance;
          }
        }

        return {
          id: c.id,
          name: c.name,
          code: c.code,
          email: c.email,
          phone: c.phone,
          address: c.address,
          city: c.city,
          state: c.state,
          taxId: c.taxId,
          totalInvoiced,
          totalPaid,
          outstanding,
          overdue,
          invoicesCount: c.invoices.length,
        };
      });

      return successResponse(profiles);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (isOfflineDevAuthEnabled()) return successResponse(AccountsStore.getCustomers(orgId));
      return errorResponse("Failed to fetch customers", "INTERNAL_ERROR", 500);
    }
  } catch (error: any) {
    console.error("[Accounts Customers GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch customers", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);

    const body = await req.json();
    const { name, email, phone, address, city, state, country, postalCode, taxId } = body;

    if (!name) return errorResponse("Customer name is required", "BAD_REQUEST", 400);

    const code = `CLI-${Date.now().toString().slice(-4)}`;

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
      }
      const newCustomer = AccountsStore.addCustomer({
        id: `cust_${orgId}_${Date.now()}`,
        organizationId: orgId,
        name,
        code,
        email: email || "",
        phone: phone || "",
        gstin: taxId || "",
        currency: "INR",
        creditLimit: 500000,
        paymentTerms: "NET_30",
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return successResponse(newCustomer, 201);
    }

    try {
      const customer = await db.client.create({
        data: {
          organizationId: orgId,
          code,
          name,
          email,
          phone,
          address,
          city,
          state,
          country: country || "India",
          postalCode,
          taxId,
          status: "ACTIVE",
        },
      });

      return successResponse(customer, 201);
    } catch (dbErr) {
      recordDbFailure(dbErr);
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to create customer", "INTERNAL_ERROR", 500);
      }
      const fallbackCustomer = AccountsStore.addCustomer({
        id: `cust_${orgId}_${Date.now()}`,
        organizationId: orgId,
        name,
        code,
        email: email || "",
        phone: phone || "",
        gstin: taxId || "",
        currency: "INR",
        creditLimit: 500000,
        paymentTerms: "NET_30",
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      return successResponse(fallbackCustomer, 201);
    }
  } catch (error: any) {
    console.error("[Accounts Customers POST Error]:", error);
    return errorResponse(error.message || "Failed to create customer", "INTERNAL_ERROR", 500);
  }
}
