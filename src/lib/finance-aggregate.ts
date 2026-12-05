import { db } from "@/lib/db";

/**
 * Computes effective invoice revenue (`paidAmount > 0 ? paidAmount : total`)
 * via database-side scalar aggregations instead of fetching all invoice rows.
 */
export async function sumOrgInvoiceRevenue(
  organizationId: string,
  startDate: Date,
  endDate: Date
): Promise<number> {
  const baseWhere = {
    organizationId,
    invoiceDate: { gte: startDate, lte: endDate },
    status: { not: "CANCELLED" },
  };
  const [paidAgg, unpaidAgg] = await Promise.all([
    db.invoice.aggregate({
      where: { ...baseWhere, paidAmount: { gt: 0 } },
      _sum: { paidAmount: true },
    }),
    db.invoice.aggregate({
      where: { ...baseWhere, NOT: { paidAmount: { gt: 0 } } },
      _sum: { total: true },
    }),
  ]);
  return (paidAgg._sum.paidAmount || 0) + (unpaidAgg._sum.total || 0);
}
