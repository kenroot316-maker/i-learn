import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';

/**
 * M11 Faith Formation gate. Every /faith/* endpoint (and the student portal's
 * faith view) must verify the caller's campus has the module enabled before
 * doing anything else — the Campus table itself is not RLS-scoped, so a direct
 * read is safe here.
 */
export async function assertFaithEnabled(
  prisma: PrismaService,
  campusId: string,
): Promise<void> {
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { faithFormationEnabled: true },
  });
  if (!campus?.faithFormationEnabled) {
    throw new ForbiddenException('Faith Formation is not enabled for this campus');
  }
}
