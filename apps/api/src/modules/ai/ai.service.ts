import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ROLE_LABELS, type RoleKey } from '@aass/shared';
import { assertFeatureEnabled } from '../../common/feature-flags';
import { PrismaService } from '../../common/prisma.service';
import { tenantStorage } from '../../common/tenant-context';
import { withTenant } from '../../common/with-tenant';
import { AuthUser } from '../auth/jwt-auth.guard';
import { AuditService } from '../audit/audit.service';
import {
  allowedAiReadOnlyTools,
  canUseAiReadOnlyTool,
  type AiReadOnlyTool,
} from './ai-tool-policy';

/**
 * I-LEARN AI assistant — Phase 1 (read-only, deterministic, citation-grounded).
 *
 * Design contract (docs/ai/ILEARN-AI-ARCHITECTURE.md):
 *  - Deny by default. A tool executes only when the role allowlist
 *    (ai-tool-policy.ts) AND the campus feature gate (`ai.enabled`) both pass.
 *  - Campus scope comes from the authenticated account (bindTenantToUser has
 *    already reconciled x-tenant-id); a question or tool argument can never
 *    widen the tenant. There is deliberately NO campusId in the request DTO.
 *  - The provider is DETERMINISTIC: intent routing over a fixed keyword table,
 *    real retrieval through the same visibility rules the domain endpoints use,
 *    and answers that carry a citation for every record they mention. No model
 *    call, so identical input yields identical output (Phase 2 reviews model
 *    hosting/billing separately).
 *  - Every query writes one governance audit row (`ai.query`), campus-scoped
 *    when the caller operates a campus, network-scoped otherwise.
 */

/** One retrieved record the answer names. Every factual line cites one. */
export interface AiCitation {
  kind: 'account' | 'campus' | 'announcement';
  id: string;
  label: string;
}

export interface AiAnswer {
  /** The tool that ran; null when the question matched no reviewed tool. */
  tool: AiReadOnlyTool | null;
  answer: string;
  citations: AiCitation[];
  answerKind: 'tool_result' | 'no_tool';
}

/** Minimal projection of an Announcement row the AI may disclose. */
interface AnnouncementRow {
  id: string;
  title: string;
  pinned: boolean;
  publishedAt: Date;
  campusId: string | null;
  author: { name: string } | null;
}

/**
 * Deterministic intent routing. Punctuation is stripped and whitespace is
 * collapsed before the fixed keyword tables run; the announcements intent wins
 * over the identity intent because it names data to retrieve, not self.
 * Unknown phrasing routes to NO tool — the provider refuses instead of
 * guessing, which is what makes it safe to expose to every role.
 */
export function routeAiQuestion(question: string): AiReadOnlyTool | null {
  const text = question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (
    /\b(announcements?|notices?|news|bulletins?|suspensions?|suspended|announce)\b/.test(text)
  ) {
    return 'announcements_list';
  }
  if (/\b(who am i|who i am|my role|my campus|my account|my name|about me)\b/.test(text)) {
    return 'who_am_i';
  }
  return null;
}

/** Honest refusal text — names the caller's reviewed tools, promises nothing else. */
export function buildUnmatchedAnswer(role: string): AiAnswer {
  const tools = allowedAiReadOnlyTools(role);
  const list = tools.length ? tools.map((tool) => `'${tool}'`).join(', ') : 'none';
  return {
    tool: null,
    answer:
      `I can only answer with the read-only tools allowed for your role: ${list}. ` +
      'Try asking about your account ("who am I") or campus announcements.',
    citations: [],
    answerKind: 'no_tool',
  };
}

@Injectable()
export class AiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Answer one query end to end. Order is deliberate:
   *  1. tool policy (role-based, campus-independent — an unreviewed tool is a
   *     policy violation wherever it comes from),
   *  2. campus scope + organization fence + `ai` feature gate (fail closed,
   *     before any tenant data is touched),
   *  3. deterministic routing and retrieval,
   *  4. one audit row per query, whatever the outcome.
   */
  async answer(caller: AuthUser, question: string, explicitTool?: AiReadOnlyTool): Promise<AiAnswer> {
    if (explicitTool && !canUseAiReadOnlyTool(caller.role, explicitTool)) {
      throw new ForbiddenException('This AI tool is not allowed for your role.');
    }

    const campusId = this.effectiveCampusId(caller);
    if (!campusId) {
      throw new BadRequestException(
        'AI queries require a campus. Network accounts must select a campus first.',
      );
    }
    await this.assertAiCampusScope(campusId, caller);
    await assertFeatureEnabled(this.prisma, campusId, 'ai');

    const tool = explicitTool ?? routeAiQuestion(question);
    const answer =
      tool === 'who_am_i'
        ? await this.whoAmI(caller, campusId)
        : tool === 'announcements_list'
          ? await this.announcementsList(caller, campusId)
          : buildUnmatchedAnswer(caller.role);

    await this.audit.write({
      campusId,
      userId: caller.sub,
      actorName: caller.name ?? caller.email,
      action: 'ai.query',
      entity: 'AiQuery',
      entityId: null,
      meta: {
        tool: answer.tool ?? 'unmatched',
        answerKind: answer.answerKind,
        role: caller.role,
        // The typed question, truncated — enough to reconstruct an incident,
        // never the whole prompt.
        question: question.slice(0, 120),
      },
    });
    return answer;
  }

  /** The reconciled tenant campus (JWT guard already bound it to the account). */
  private effectiveCampusId(caller: AuthUser): string | null {
    return tenantStorage.getStore()?.campusId ?? caller.campusId ?? null;
  }

  /**
   * Re-audit #78 fence, announcements.assertCampusTarget precedent: a network
   * account may operate a campus it selected ONLY if the campus exists and
   * belongs to its organization. Campus-bound callers are already pinned to
   * their own campus by bindTenantToUser, so this re-check is a cheap no-op
   * for them and the only wall for network roles.
   */
  private async assertAiCampusScope(campusId: string, caller: AuthUser): Promise<void> {
    const [campus, me] = await Promise.all([
      this.prisma.campus.findUnique({
        where: { id: campusId },
        select: { id: true, organizationId: true },
      }),
      this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { organizationId: true },
      }),
    ]);
    if (!campus) throw new BadRequestException('Campus not found.');
    if (me?.organizationId && campus.organizationId !== me.organizationId) {
      throw new BadRequestException('Campus belongs to a different organization.');
    }
  }

  /**
   * who_am_i — the caller's own identity and the operated campus's public
   * label. Campus is not RLS-scoped (common/feature-flags.ts precedent), so
   * this read is safe; it discloses only what the portals already show.
   */
  private async whoAmI(caller: AuthUser, campusId: string): Promise<AiAnswer> {
    const [me, campus] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: caller.sub },
        select: { id: true, name: true, role: true },
      }),
      this.prisma.campus.findUnique({
        where: { id: campusId },
        select: { id: true, name: true, levelTypes: true },
      }),
    ]);

    const citations: AiCitation[] = [];
    const name = me?.name ?? caller.name ?? caller.email;
    citations.push({ kind: 'account', id: me?.id ?? caller.sub, label: name });

    const roleLabel = ROLE_LABELS[caller.role as RoleKey] ?? caller.role;
    let campusPhrase: string;
    if (campus) {
      campusPhrase = `Campus: ${campus.name}${
        campus.levelTypes.length ? ` (${campus.levelTypes.join(', ')})` : ''
      }.`;
      citations.push({ kind: 'campus', id: campus.id, label: campus.name });
    } else {
      campusPhrase = 'Campus: (unavailable).';
    }

    return {
      tool: 'who_am_i',
      answer: `You are ${name}, ${roleLabel}. ${campusPhrase}`,
      citations,
      answerKind: 'tool_result',
    };
  }

  /**
   * announcements_list — the announcements controller's visibility rule
   * verbatim (audience has ALL or the caller's role; campus rows inside
   * withTenant, network rows only when no tenant session), pinned to the
   * caller's reconciled campus. Response fields are the minimized subset:
   * title, date, author display name, scope — never raw bodies of unpublished
   * material (Announcement has no draft state, so the full visibility rule is
   * the whole story).
   */
  private async announcementsList(caller: AuthUser, campusId: string): Promise<AiAnswer> {
    const where = { OR: [{ audience: { has: 'ALL' } }, { audience: { has: caller.role } }] };
    const orderBy = [{ pinned: 'desc' as const }, { publishedAt: 'desc' as const }];
    const include = { author: { select: { name: true } } };
    // The AI discloses LESS than the list endpoint, not more: five citations.
    const rows: AnnouncementRow[] = await withTenant(this.prisma, campusId, (tx) =>
      tx.announcement.findMany({ where, orderBy, take: 5, include }),
    );

    const citations: AiCitation[] = rows.map((row) => ({
      kind: 'announcement' as const,
      id: row.id,
      label: row.title,
    }));

    let answer: string;
    if (rows.length === 0) {
      answer = 'No announcements are visible to your role on this campus right now.';
    } else {
      const lines = rows.map((row) => {
        const day = row.publishedAt.toISOString().slice(0, 10);
        const scope = row.campusId ? 'campus' : 'network';
        return `- [${day}] ${row.title} (posted by ${row.author?.name ?? 'Unknown'}, ${scope})`;
      });
      answer = `Here are the ${rows.length} announcement(s) visible to your role on this campus:\n${lines.join('\n')}`;
    }

    return { tool: 'announcements_list', answer, citations, answerKind: 'tool_result' };
  }
}
