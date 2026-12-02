import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Serialize every operation that can allocate a seat or reduce a section's
 * capacity. The Section row is the shared mutex: callers must acquire it
 * BEFORE counting ENROLLED rows and keep the same transaction open through
 * the corresponding Enrollment/Section write.
 *
 * IDs are locked in a stable order so multi-section moves do not deadlock.
 * This query runs under the caller's withTenant() transaction; Section RLS
 * therefore continues to restrict the lock to the active campus.
 */
export async function lockSectionCapacityRows(
  tx: Tx,
  sectionIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(sectionIds.filter((id) => id.trim().length > 0))].sort();
  if (ids.length === 0) return;

  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM public."Section"
    WHERE "id" IN (${Prisma.join(ids)})
    ORDER BY "id"
    FOR UPDATE
  `;
}
