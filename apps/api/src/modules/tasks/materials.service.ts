import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EnrollmentStatus, Prisma, Role } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { PrismaService } from '../../common/prisma.service';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';

type Tx = Prisma.TransactionClient;

/**
 * Mirrors TasksService's oversight list on purpose: materials ARE course-page
 * content and answer to the SAME two fact patterns — the load's teacher authors,
 * oversight reads. If the platform ever adds an oversight role it must be added
 * in both places; the duplicate is deliberate and documented (the repo's
 * established pattern for cross-module mirrors), and consolidating both into a
 * shared LoadAccess helper is the follow-up slice that touches TasksService.
 */
const OVERSIGHT_ROLES: readonly string[] = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN];

export interface MaterialInput {
  title: string;
  body?: string | null;
  linkUrl?: string | null;
  availableFrom?: string | null;
}

export type MaterialUpdateInput = Partial<Omit<MaterialInput, 'title'>> & {
  title?: string;
};

/**
 * S22 course-page materials (M8-lite) — resources a teacher pins to a class.
 *
 * Extracted into its own service beside TasksService so the feature lands
 * without rewriting the 3,000-line task service. Every ownership gate here
 * mirrors the task module's (`resolveLoad` for loads, `requireStudent` for the
 * learner projection) and every write is gated on the same `tasks` feature
 * flag, so a campus that did not buy the module gets 403 from all of them.
 * Audit rows are written after the transaction commits — the same ordering
 * TasksModule documents.
 */
@Injectable()
export class MaterialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------ the gates ------------------------------- */

  /**
   * Mirrors TasksService.resolveLoad: 'author' mode is the teacher of the load,
   * 'read' mode additionally admits oversight. Returns the slice materials
   * actually render.
   */
  private async resolveLoad(
    tx: Tx,
    caller: AuthUser,
    loadId: string,
    mode: 'author' | 'read',
  ) {
    const load = await tx.sectionSubject.findUnique({
      where: { id: loadId },
      include: {
        subject: { select: { code: true, name: true } },
        section: { select: { id: true, name: true } },
      },
    });
    if (!load) throw new NotFoundException('Teaching load not found');

    const isMine = load.facultyId === caller.sub;
    if (mode === 'author') {
      if (!isMine) {
        throw new ForbiddenException('You can only manage materials for your own classes.');
      }
    } else if (!isMine && !OVERSIGHT_ROLES.includes(caller.role)) {
      throw new ForbiddenException('You can only view materials for your own classes.');
    }

    return {
      loadId: load.id,
      sectionName: load.section.name,
      subjectCode: load.subject.code,
      subjectName: load.subject.name,
      isMine,
    };
  }

  private loadOf(tx: Tx, caller: AuthUser, loadId: string) {
    return this.resolveLoad(tx, caller, loadId, 'author');
  }

  /** Mirrors TasksService.requireStudent. */
  private async requireStudent(tx: Tx, caller: AuthUser) {
    const student = await tx.student.findFirst({
      where: { userId: caller.sub },
      include: {
        person: true,
        enrollments: { select: { sectionId: true, section: { select: { name: true } } } },
      },
    });
    if (!student) {
      throw new ForbiddenException('This account is not linked to a learner record.');
    }
    return {
      id: student.id,
      name: `${student.person.lastName}, ${student.person.firstName}`,
      sectionName: student.enrollments[0]?.section.name ?? null,
    };
  }

  private async record(
    campusId: string,
    caller: AuthUser,
    action: string,
    entityId: string,
    meta: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action,
      entity: 'Task',
      entityId,
      meta,
    });
  }

  /* ---------------------------- S22 materials ----------------------------- */

  /** The author's view of one load's course page (archived included). */
  async loadMaterials(campusId: string, caller: AuthUser, loadId: string) {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    return withTenant(this.prisma, campusId, async (tx) => {
      const load = await this.resolveLoad(tx, caller, loadId, 'read');
      const materials = await tx.learningMaterial.findMany({
        where: { sectionSubjectId: load.loadId },
        orderBy: [{ archivedAt: 'asc' }, { createdAt: 'desc' }],
      });
      const now = new Date();
      return {
        load: {
          id: load.loadId,
          sectionName: load.sectionName,
          subjectCode: load.subjectCode,
          subjectName: load.subjectName,
        },
        canAuthor: load.isMine,
        materials: materials.map((row) => ({
          id: row.id,
          title: row.title,
          body: row.body,
          linkUrl: row.linkUrl,
          availableFrom: row.availableFrom?.toISOString() ?? null,
          archivedAt: row.archivedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          // The author's view states visibility the way a learner experiences it.
          visible:
            row.archivedAt === null && (row.availableFrom === null || row.availableFrom <= now),
        })),
      };
    });
  }

  async createMaterial(
    campusId: string,
    caller: AuthUser,
    loadId: string,
    input: MaterialInput,
  ): Promise<{ id: string }> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    const title = input.title?.trim();
    if (!title) throw new BadRequestException('A material needs a title.');
    if (!input.body?.trim() && !input.linkUrl?.trim()) {
      throw new BadRequestException(
        'A material needs a note or a link — give learners something to open.',
      );
    }
    if (input.linkUrl && !/^https?:\/\//i.test(input.linkUrl.trim())) {
      throw new BadRequestException('The link must start with http:// or https://.');
    }
    const availableFrom = materialDateOrNull(input.availableFrom);
    return withTenant(this.prisma, campusId, async (tx) => {
      const load = await this.loadOf(tx, caller, loadId);
      const material = await tx.learningMaterial.create({
        data: {
          campusId,
          sectionSubjectId: load.loadId,
          createdById: caller.sub,
          title,
          body: input.body?.trim() || null,
          linkUrl: input.linkUrl?.trim() || null,
          availableFrom,
        },
      });
      await this.record(campusId, caller, 'task.material.created', material.id, {
        loadId: load.loadId,
        title,
      });
      return { id: material.id };
    });
  }

  async updateMaterial(
    campusId: string,
    caller: AuthUser,
    materialId: string,
    input: MaterialUpdateInput,
  ): Promise<{ ok: true }> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    const title = input.title === undefined ? undefined : input.title?.trim();
    if (title !== undefined && !title) {
      throw new BadRequestException('A material needs a title.');
    }
    const body = input.body === undefined ? undefined : input.body?.trim() || null;
    const linkUrl = input.linkUrl === undefined ? undefined : input.linkUrl?.trim() || null;
    if (linkUrl !== undefined && linkUrl !== null && !/^https?:\/\//i.test(linkUrl)) {
      throw new BadRequestException('The link must start with http:// or https://.');
    }
    const availableFrom =
      input.availableFrom === undefined ? undefined : materialDateOrNull(input.availableFrom);
    return withTenant(this.prisma, campusId, async (tx) => {
      const existing = await this.materialOfAuthor(tx, caller, materialId);
      // The merge rule: an edit may clear either field, but the material must
      // never end up with neither — learners would open a title to nothing.
      const keepsBody = body !== undefined ? body : existing.body;
      const keepsLink = linkUrl !== undefined ? linkUrl : existing.linkUrl;
      if (!keepsBody && !keepsLink) {
        throw new BadRequestException(
          'A material needs a note or a link — give learners something to open.',
        );
      }
      await tx.learningMaterial.update({
        where: { id: materialId },
        data: {
          ...(title !== undefined ? { title } : {}),
          ...(body !== undefined ? { body } : {}),
          ...(linkUrl !== undefined ? { linkUrl } : {}),
          ...(availableFrom !== undefined ? { availableFrom } : {}),
        },
      });
      await this.record(campusId, caller, 'task.material.updated', materialId, {
        fields: [
          ...(title !== undefined ? ['title'] : []),
          ...(body !== undefined ? ['body'] : []),
          ...(linkUrl !== undefined ? ['linkUrl'] : []),
          ...(availableFrom !== undefined ? ['availableFrom'] : []),
        ],
      });
      return { ok: true as const };
    });
  }

  async archiveMaterial(
    campusId: string,
    caller: AuthUser,
    materialId: string,
  ): Promise<{ ok: true }> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.materialOfAuthor(tx, caller, materialId);
      await tx.learningMaterial.update({
        where: { id: materialId },
        data: { archivedAt: new Date() },
      });
      await this.record(campusId, caller, 'task.material.archived', materialId, {});
      return { ok: true as const };
    });
  }

  async unarchiveMaterial(
    campusId: string,
    caller: AuthUser,
    materialId: string,
  ): Promise<{ ok: true }> {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    return withTenant(this.prisma, campusId, async (tx) => {
      await this.materialOfAuthor(tx, caller, materialId);
      await tx.learningMaterial.update({
        where: { id: materialId },
        data: { archivedAt: null },
      });
      await this.record(campusId, caller, 'task.material.unarchived', materialId, {});
      return { ok: true as const };
    });
  }

  /**
   * The learner's course pages: visible materials across every section the
   * student is enrolled in, grouped per load. Same publication rules as the
   * faculty projection claims above, applied from the other side.
   */
  async studentMaterials(campusId: string, caller: AuthUser) {
    await assertFeatureEnabled(this.prisma, campusId, 'tasks');
    return withTenant(this.prisma, campusId, async (tx) => {
      const student = await this.requireStudent(tx, caller);
      const now = new Date();
      const enrollments = await tx.enrollment.findMany({
        where: { studentId: student.id, status: EnrollmentStatus.ENROLLED },
        select: { sectionId: true },
      });
      const sectionIds = enrollments.map((row) => row.sectionId);
      const materials = sectionIds.length
        ? await tx.learningMaterial.findMany({
            where: {
              archivedAt: null,
              OR: [{ availableFrom: null }, { availableFrom: { lte: now } }],
              load: { sectionId: { in: sectionIds } },
            },
            include: {
              load: {
                include: {
                  subject: { select: { code: true, name: true } },
                  section: { select: { name: true } },
                  term: { select: { code: true } },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      const byLoad = new Map<
        string,
        Array<{
          id: string;
          title: string;
          body: string | null;
          linkUrl: string | null;
          availableFrom: string | null;
          createdAt: string;
        }>
      >();
      for (const row of materials) {
        const key = row.load.id;
        if (!byLoad.has(key)) byLoad.set(key, []);
        byLoad.get(key)!.push({
          id: row.id,
          title: row.title,
          body: row.body,
          linkUrl: row.linkUrl,
          availableFrom: row.availableFrom?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        });
      }
      const loads = [...byLoad.entries()].map(([loadId, items]) => {
        const first = materials.find((row) => row.load.id === loadId)!.load;
        return {
          loadId,
          subjectCode: first.subject.code,
          subjectName: first.subject.name,
          sectionName: first.section.name,
          termCode: first.term.code,
          materials: items,
        };
      });
      return {
        student: { id: student.id, name: student.name, sectionName: student.sectionName },
        loads,
      };
    });
  }

  /** The material's owning load, with the author gate applied. */
  private async materialOfAuthor(tx: Tx, caller: AuthUser, materialId: string) {
    const material = await tx.learningMaterial.findUnique({
      where: { id: materialId },
      select: { id: true, title: true, body: true, linkUrl: true, sectionSubjectId: true },
    });
    if (!material) throw new NotFoundException('Material not found');
    await this.loadOf(tx, caller, material.sectionSubjectId); // author gate
    return material;
  }
}

/**
 * Materials' schedule field. `undefined` leaves the column alone (PATCH),
 * `null` clears it. Mirrors the task-window parsing minus the task-window
 * rules materials do not have.
 */
function materialDateOrNull(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('That is not a valid date.');
  return date;
}
