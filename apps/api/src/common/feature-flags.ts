import { ForbiddenException } from '@nestjs/common';
import { FEATURE_LABELS, hasFeature, campusFeatures, type FeatureKey } from '@aass/shared';
import { PrismaService } from './prisma.service';

/**
 * Server-side half of the per-campus feature flags. The catalog itself lives in
 * `@aass/shared` so the web client filters its navigation by exactly the same
 * rules the API enforces — one definition, no drift.
 *
 * Re-exported here because API code should not have to reach into the shared
 * package for the everyday names.
 */
export {
  FEATURE_KEYS,
  FEATURE_LABELS,
  FEATURE_DESCRIPTIONS,
  campusFeatures,
  campusHasFeature,
  hasFeature,
} from '@aass/shared';
export type { CampusFeatureFlags, FeatureKey, ElectionTier } from '@aass/shared';

/**
 * Gate for a feature route. Mirrors assertFaithEnabled(): reads the campus
 * directly (Campus is not RLS-scoped, so this is safe before or outside a tenant
 * transaction) and throws 403 when the feature is off.
 *
 * Call it FIRST in a handler, before any tenant work, so a disabled module costs
 * one indexed lookup and never touches tenant data.
 */
export async function assertFeatureEnabled(
  prisma: PrismaService,
  campusId: string,
  key: FeatureKey,
): Promise<void> {
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { featureFlags: true },
  });
  if (!hasFeature(campusFeatures(campus?.featureFlags), key)) {
    throw new ForbiddenException(`${FEATURE_LABELS[key]} is not enabled for this campus`);
  }
}
