import { Prisma } from '../../generated/prisma/client.js';

/** Raw SQL is justified here solely to acquire PostgreSQL's transaction-scoped family lock. */
export function createStaffSessionFamilyLocker(
  transaction: Prisma.TransactionClient,
): (familyId: string) => Promise<void> {
  return async (familyId: string): Promise<void> => {
    await transaction.$queryRaw(
      Prisma.sql`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`staff:${familyId}`}, 0))) AS family_lock`,
    );
  };
}
