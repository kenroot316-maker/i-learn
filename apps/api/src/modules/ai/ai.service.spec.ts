import { tenantStorage } from '../../common/tenant-context';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import { AiService, buildUnmatchedAnswer, routeAiQuestion } from './ai.service';
import type { AiReadOnlyTool } from './ai-tool-policy';

/**
 * The Phase 1 AI provider, tested at the boundary withTenant() actually uses —
 * $transaction + the tx client — so which campus every read and audit write ran
 * under is part of what the tests observe (audit.service.spec convention:
 * constructed by hand, no @nestjs/testing, no database).
 */

const ORG_ID = 'org-main';
const CAMPUS_IN = 'campus-in';

interface CampusRow {
  id: string;
  organizationId: string | null;
  name: string;
  levelTypes: string[];
  featureFlags: unknown;
}

function campusRow(overrides: Partial<CampusRow> = {}): CampusRow {
  return {
    id: CAMPUS_IN,
    organizationId: ORG_ID,
    name: 'SFC JHS Campus',
    levelTypes: ['JHS'],
    featureFlags: { ai: { enabled: true } },
    ...overrides,
  };
}

function caller(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    sub: 'user-1',
    email: 'student.jhs@aass.local',
    role: 'STUDENT',
    campusId: CAMPUS_IN,
    name: 'Miguel Fernandez',
    ...overrides,
  };
}

/** The audit payload AuditService.write hands to tx.auditLog.create. */
interface AuditWrite {
  campusId: string | null;
  action: string;
  entity: string;
  meta: { tool: string; answerKind: string; role: string; question: string };
}

/** The retrieval query the service hands to tx.announcement.findMany. */
interface AnnouncementQuery {
  where: { OR: Array<Record<string, unknown>> };
  orderBy: unknown[];
  take: number;
  include: unknown;
}

/** One RLS transaction mock — records which tenant it ran for. */
function makeTx(announcementRows: Array<Record<string, unknown>> = []) {
  const tx = {
    tenants: [] as string[],
    $executeRaw: jest.fn(async (_strings: TemplateStringsArray, tenant: string) => {
      tx.tenants.push(tenant); // set_config('app.tenant_id', …) ran for this campus
      return 1;
    }),
    auditLog: { create: jest.fn(async ({ data }: { data: AuditWrite }) => data) },
    announcement: {
      findMany: jest.fn(async (_args: AnnouncementQuery) => announcementRows),
    },
  };
  return tx;
}

function announcement(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ann-1',
    title: 'Verification notice',
    audience: ['ALL'],
    pinned: false,
    publishedAt: new Date('2026-12-20T01:00:00.000Z'),
    campusId: CAMPUS_IN,
    author: { name: 'Rowena Villaflor' },
    ...overrides,
  };
}

function buildService(campus: CampusRow, tx = makeTx()) {
  const prisma = {
    campus: {
      findUnique: jest.fn(async () => campus),
    },
    user: {
      findUnique: jest.fn(async () => ({
        id: 'user-1',
        name: 'Miguel Fernandez',
        organizationId: ORG_ID,
      })),
    },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn((fn: (client: unknown) => Promise<unknown>) => fn(tx)),
  };
  const service = new AiService(
    prisma as unknown as ConstructorParameters<typeof AiService>[0],
    new AuditService(prisma as unknown as ConstructorParameters<typeof AuditService>[0]),
  );
  return { service, prisma, tx };
}

describe('AI question routing (deterministic)', () => {
  it('maps reviewed phrasings to the two starter tools', () => {
    expect(routeAiQuestion('Who am I?')).toBe('who_am_i');
    expect(routeAiQuestion('what is my role here')).toBe('who_am_i');
    expect(routeAiQuestion('Tell me about my campus')).toBe('who_am_i');
    expect(routeAiQuestion('What are the announcements today?')).toBe('announcements_list');
    expect(routeAiQuestion('any suspension notices?')).toBe('announcements_list');
    expect(routeAiQuestion('CAMPUS NEWS!!!')).toBe('announcements_list');
  });

  it('normalizes punctuation and whitespace before matching', () => {
    expect(routeAiQuestion('  WHO   AM    I?!')).toBe('who_am_i');
    expect(routeAiQuestion('Announcement...list...please')).toBe('announcements_list');
  });

  it('routes unknown phrasing to no tool — the provider refuses, never guesses', () => {
    expect(routeAiQuestion('Tell me a story')).toBeNull();
    expect(routeAiQuestion('export every student record')).toBeNull();
    expect(routeAiQuestion('')).toBeNull();
  });

  it('prefers the data-retrieval intent when a question names both', () => {
    expect(routeAiQuestion('who am I on the announcements list')).toBe('announcements_list');
  });
});

describe('i-learn AI Phase 1 service gates and answers', () => {
  it('answers who_am_i from the caller’s own account and operated campus, and audits under that campus', async () => {
    const { service, prisma, tx } = buildService(campusRow());
    const answer = await service.answer(caller(), 'Who am I?');

    expect(answer.tool).toBe('who_am_i');
    expect(answer.answerKind).toBe('tool_result');
    expect(answer.answer).toContain('Miguel Fernandez');
    expect(answer.answer).toContain('Student');
    expect(answer.answer).toContain('SFC JHS Campus');
    expect(answer.citations).toEqual([
      { kind: 'account', id: 'user-1', label: 'Miguel Fernandez' },
      { kind: 'campus', id: CAMPUS_IN, label: 'SFC JHS Campus' },
    ]);

    // The audit write rode the caller's campus tenant session, not the owner.
    expect(tx.tenants).toEqual([CAMPUS_IN]);
    const written = tx.auditLog.create.mock.calls[0][0].data as AuditWrite;
    expect(written.action).toBe('ai.query');
    expect(written.campusId).toBe(CAMPUS_IN);
    expect(written.meta.tool).toBe('who_am_i');
    expect(written.meta.role).toBe('STUDENT');

    // Campus lookups stay on the plain client (Campus is not RLS-scoped).
    expect(prisma.campus.findUnique).toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('runs announcements retrieval inside the caller’s campus tenant with the announcements visibility rule', async () => {
    const rows = [announcement({ id: 'ann-1', title: 'First notice' }), announcement({ id: 'ann-2', title: 'Second notice', author: null })];
    const { service, tx } = buildService(campusRow(), makeTx(rows));
    const answer = await service.answer(caller(), 'Any announcements?');

    expect(answer.tool).toBe('announcements_list');
    expect(answer.answer).toContain('First notice');
    expect(answer.answer).toContain('Second notice');
    expect(answer.citations.map((citation) => citation.id)).toEqual(['ann-1', 'ann-2']);

    const query = tx.announcement.findMany.mock.calls[0][0];
    expect(query.where.OR).toEqual([
      { audience: { has: 'ALL' } },
      { audience: { has: 'STUDENT' } },
    ]);
    expect(query.take).toBe(5);
    // Two tenant transactions per query: the retrieval, then the audit write.
    expect(tx.tenants).toEqual([CAMPUS_IN, CAMPUS_IN]);
  });

  it('fails closed when the campus ai flag is off — no retrieval, no audit row', async () => {
    const rows = [announcement()];
    const { service, tx } = buildService(campusRow({ featureFlags: { ai: { enabled: false } } }), makeTx(rows));

    await expect(service.answer(caller(), 'Any announcements?')).rejects.toMatchObject({
      status: 403,
    });
    expect(tx.announcement.findMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('treats an absent ai flag exactly like an explicit off (fail closed)', async () => {
    const { service, tx } = buildService(campusRow({ featureFlags: {} }), makeTx());
    await expect(service.answer(caller(), 'Who am I?')).rejects.toMatchObject({ status: 403 });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('denies an explicit tool outside the caller’s role allowlist before any campus work', async () => {
    const { service, tx } = buildService(campusRow(), makeTx());
    await expect(
      service.answer(caller({ role: 'UNKNOWN_ROLE' }), 'Who am I?', 'who_am_i' as AiReadOnlyTool),
    ).rejects.toMatchObject({ status: 403 });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('requires a campus for network accounts that selected none', async () => {
    const { service, tx } = buildService(campusRow(), makeTx());
    await expect(
      service.answer(caller({ role: 'SUPER_ADMIN', campusId: null, name: 'Network Super Admin' }), 'Who am I?'),
    ).rejects.toMatchObject({ status: 400 });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('lets a network account answer under the campus it selected via the reconciled tenant store', async () => {
    const rows = [announcement({ title: 'Network selection read' })];
    const { service, tx } = buildService(campusRow(), makeTx(rows));
    const networkCaller = caller({ role: 'SUPER_ADMIN', campusId: null, name: 'Network Super Admin' });

    const answer = await tenantStorage.run({ campusId: CAMPUS_IN }, () =>
      service.answer(networkCaller, 'announcements'),
    );

    expect(answer.tool).toBe('announcements_list');
    // Retrieval + audit, both under the campus the network caller selected.
    expect(tx.tenants).toEqual([CAMPUS_IN, CAMPUS_IN]);
  });

  it('refuses a campus outside the caller’s organization (re-audit #78 fence)', async () => {
    const { service } = buildService(campusRow({ organizationId: 'org-other' }));
    await expect(service.answer(caller(), 'Who am I?')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('fails closed when the operated campus no longer exists', async () => {
    const prisma = {
      campus: { findUnique: jest.fn(async () => null) },
      user: { findUnique: jest.fn(async () => ({ id: 'user-1', organizationId: ORG_ID })) },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = new AiService(
      prisma as unknown as ConstructorParameters<typeof AiService>[0],
      new AuditService(prisma as unknown as ConstructorParameters<typeof AuditService>[0]),
    );
    await expect(service.answer(caller(), 'Who am I?')).rejects.toMatchObject({ status: 400 });
  });

  it('answers an unmatched question with an honest refusal and still audits it', async () => {
    const { service, tx } = buildService(campusRow(), makeTx());
    const answer = await service.answer(caller(), 'Tell me a story');

    expect(answer.tool).toBeNull();
    expect(answer.answerKind).toBe('no_tool');
    expect(answer.answer).toContain("'who_am_i'");
    expect(answer.answer).toContain("'announcements_list'");
    expect(answer.citations).toEqual([]);

    const written = tx.auditLog.create.mock.calls[0][0].data as AuditWrite;
    expect(written.action).toBe('ai.query');
    expect(written.meta.tool).toBe('unmatched');
  });

  it('truncates an over-long question in the audit meta instead of storing the whole prompt', async () => {
    const { service, tx } = buildService(campusRow(), makeTx());
    const longQuestion = 'who am I'.padEnd(400, ' x');
    await service.answer(caller(), longQuestion, 'who_am_i');

    const written = tx.auditLog.create.mock.calls[0][0].data as AuditWrite;
    expect(written.meta.question.length).toBeLessThanOrEqual(120);
    expect(written.meta.question.startsWith('who am I')).toBe(true);
  });
});

describe('buildUnmatchedAnswer', () => {
  it('names the caller’s reviewed tools, or none for an unknown role', () => {
    const canonical = buildUnmatchedAnswer('STUDENT');
    expect(canonical.answer).toContain("'who_am_i'");
    expect(canonical.answer).toContain("'announcements_list'");

    expect(buildUnmatchedAnswer('UNKNOWN_ROLE').answer).toContain('none');
  });
});
