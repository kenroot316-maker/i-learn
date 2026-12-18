import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Pure tenancy rules (item #10) — the N5 flags-copy contract, kept
 * function-only (like passwords.ts / users.transfer.ts) so the rules the
 * network console depends on are unit-testable without a database
 * (tenancy.rules.spec.ts). The controller owns the reads and writes; this
 * file owns the decisions that must never weaken.
 *
 * PORT NOTE (item #10): legacy's tenancy.rules.ts also carried the N1
 * last-active-campus archive guard (assertCampusStatusChange) — deliberately
 * not ported: this repo's Campus carries no status column, so archived-campus
 * rules have no schema basis here (the same named adaptation item #9 recorded
 * for the transfer surface).
 */

/**
 * The N5 flags-copy contract: the source campus must exist and belong to the
 * SAME organization as the target. Cross-org copies would leak configuration
 * (feature flags, module tiers) between organizations, and a SUPER_ADMIN's
 * picker only ever offers same-org campuses — a direct API caller gets the
 * same fence.
 */
export function assertFlagsCopySource(
  source: { id: string; organizationId: string } | null | undefined,
  target: { id: string; organizationId: string },
): asserts source is { id: string; organizationId: string } {
  if (!source) {
    throw new NotFoundException('Source campus not found');
  }
  if (source.organizationId !== target.organizationId) {
    throw new BadRequestException('Source campus belongs to a different organization.');
  }
}

/**
 * What lands on the target's `featureFlags` column: the source value VERBATIM —
 * replace, never merge, so "copy flags" is exactly what the label promises (a
 * merge would silently resurrect flags the source turned off). A null/missing
 * source JSON copies as null (Prisma DbNull): the target becomes unconfigured,
 * which fails closed exactly like a campus never configured.
 */
export function flagsCopyPayload(
  sourceFlags: Prisma.JsonValue | null | undefined,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  if (sourceFlags === null || sourceFlags === undefined) {
    return Prisma.DbNull;
  }
  return sourceFlags as Prisma.InputJsonValue;
}
