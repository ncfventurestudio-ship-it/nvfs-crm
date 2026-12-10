import { Prisma } from "@prisma/client";

type TxClient = Prisma.TransactionClient;

/**
 * Reverses the Account.balance impact of a journal entry's lines and deletes the entry.
 */
export async function reverseAndDeleteJournalEntry(
  tx: TxClient,
  organizationId: string,
  journalId: string
): Promise<boolean> {
  const journal = await tx.journalEntry.findFirst({
    where: { id: journalId, organizationId },
    include: {
      lines: {
        include: { account: { select: { id: true, type: true } } },
      },
    },
  });
  if (!journal) return false;

  for (const line of journal.lines) {
    const isDebit = line.type === "DEBIT";
    const accType = line.account?.type;
    // Normal forward delta: ASSET/EXPENSE => +amt on DEBIT, -amt on CREDIT; others => -amt on DEBIT, +amt on CREDIT
    let forwardDelta = 0;
    if (accType === "ASSET" || accType === "EXPENSE") {
      forwardDelta = isDebit ? line.amount : -line.amount;
    } else {
      forwardDelta = isDebit ? -line.amount : line.amount;
    }
    const reverseDelta = -forwardDelta;
    if (reverseDelta !== 0) {
      await tx.account.update({
        where: { id: line.accountId },
        data: { balance: { increment: reverseDelta } },
      });
    }
  }

  await tx.journalEntry.delete({ where: { id: journal.id } });
  return true;
}

/**
 * Finds and reverses all journal entries linked to a specific source record (e.g. INVOICE, BILL, PAYMENT).
 */
export async function reverseJournalEntriesForSource(
  tx: TxClient,
  organizationId: string,
  sourceType: string,
  sourceId: string
): Promise<number> {
  const entries = await tx.journalEntry.findMany({
    where: { organizationId, sourceType, sourceId },
    select: { id: true },
  });
  let count = 0;
  for (const e of entries) {
    if (await reverseAndDeleteJournalEntry(tx, organizationId, e.id)) {
      count++;
    }
  }
  return count;
}
