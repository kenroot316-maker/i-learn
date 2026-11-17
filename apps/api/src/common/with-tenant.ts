import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/**
 * Runs a unit of work inside a transaction with the `app.tenant_id` session
 * variable set, so PostgreSQL Row-Level Security policies (scripts/db/001-rls.sql)
 * scope every statement to the given campus. This is the defense-in-depth layer
 * behind application-level tenant scoping (docs/04 §2, docs/05 §2).
 */
export async function withTenant<T>(
  prisma: PrismaService,
  campusId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${campusId}, true)`;
    return fn(tx);
  });
}
