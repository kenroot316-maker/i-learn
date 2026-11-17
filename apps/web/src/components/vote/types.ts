import type { BadgeTone } from '@/components/ui';

/**
 * The elections API contract, mirrored from the live responses.
 *
 * These are `interface`s rather than generated types on purpose: the web app is
 * built and shipped separately from the API, so a shape change should be a
 * compile error here rather than a silent `undefined` at runtime. Every field
 * below was read off a real response, not inferred from the service.
 */

export type ElectionStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'OPEN'
  | 'CLOSED'
  | 'PUBLISHED'
  | 'CANCELLED';

export type ElectionKind = 'SSG' | 'FACULTY' | 'PARENT' | 'OTHER';
export type PositionScope = 'CAMPUS' | 'LEVEL' | 'GRADE' | 'PROGRAM';
export type CandidateStatus = 'ACTIVE' | 'WITHDRAWN' | 'DISQUALIFIED';

/** The API's reaction vocabulary. Rendered as glyphs by `REACTION_GLYPH`. */
export const REACTION_KEYS = ['clap', 'heart', 'tada', 'fire', 'star'] as const;
export type ReactionKey = (typeof REACTION_KEYS)[number];

export interface ReactionCount {
  emoji: string;
  count: number;
  mine: boolean;
}

/* ------------------------------- reads ---------------------------------- */

export interface VoteCandidate {
  id: string;
  displayName: string;
  party: string | null;
  slogan: string | null;
  bio: string | null;
  photoAssetId: string | null;
  order: number;
}

/** A position as the public page and the ballot see it. */
export interface VotePosition {
  id: string;
  title: string;
  description: string | null;
  scope: PositionScope;
  maxSelections: number;
  levelType: string | null;
  gradeLevel: string | null;
  program: string | null;
  candidates: VoteCandidate[];
}

/** One row of `GET /elections/mine` — the voter's list. */
export interface MyElection {
  id: string;
  title: string;
  description: string | null;
  kind: ElectionKind;
  status: ElectionStatus;
  bannerAssetId: string | null;
  startsAt: string;
  endsAt: string;
  resultsVisibility: string;
  hasVoted: boolean;
  votedAt: string | null;
  myRole: string;
  resultsPublic: boolean;
}

/** `GET /elections/:id` — the branded public page. Never carries results. */
export interface ElectionPage {
  id: string;
  title: string;
  description: string | null;
  kind: ElectionKind;
  status: ElectionStatus;
  bannerAssetId: string | null;
  startsAt: string;
  endsAt: string;
  resultsVisibility: string;
  resultsPublic: boolean;
  canManage: boolean;
  myBallot: { hasVoted: boolean; votedAt: string | null; role: string } | null;
  positions: VotePosition[];
}

/** `GET /elections/:id/ballot` — what the voter may actually mark. */
export interface BallotPayload {
  election: {
    id: string;
    title: string;
    status: ElectionStatus;
    startsAt: string;
    endsAt: string;
  };
  /** Server-computed: status is OPEN *and* we are inside the window. */
  open: boolean;
  hasVoted: boolean;
  voterRole: string;
  positions: Array<{
    id: string;
    title: string;
    description: string | null;
    maxSelections: number;
    scope: PositionScope;
    /**
     * Scope discriminators. Present so the ballot can tell two same-titled
     * positions apart ("President" campus-wide vs "President — Grade 7"). They
     * carry no tally information, so this payload still reveals no results.
     */
    levelType: string | null;
    gradeLevel: string | null;
    program: string | null;
    candidates: VoteCandidate[];
  }>;
}

export interface TalliedCandidate {
  candidateId: string;
  displayName: string;
  party: string | null;
  photoAssetId: string | null;
  status: CandidateStatus;
  votes: number;
  percent: number;
  rank: number;
}

export interface TalliedPosition {
  positionId: string;
  title: string;
  scope: PositionScope;
  maxSelections: number;
  levelType: string | null;
  gradeLevel: string | null;
  program: string | null;
  ballotsWithChoice: number;
  abstentions: number;
  candidates: TalliedCandidate[];
}

export interface Tally {
  ballotsCounted: number;
  ballotsCast: number;
  chainMismatch: boolean;
  positions: TalliedPosition[];
}

export interface LivePayload {
  election: {
    id: string;
    title: string;
    status: ElectionStatus;
    startsAt: string;
    endsAt: string;
    resultsVisibility: string;
    resultsPublic: boolean;
  };
  turnout: {
    eligible: number;
    voted: number;
    percent: number;
    recentVotes: number;
    windowMinutes: number;
    ratePerMinute: number;
  };
  byRole: Array<{ role: string; eligible: number; voted: number; percent: number }>;
  byLevel: Array<{ levelType: string; eligible: number; voted: number }>;
  reactions: ReactionCount[];
  /** Null until results are public, or for a caller who manages the election. */
  results: Tally | null;
}

export interface ResultsPayload extends Tally {
  election: {
    id: string;
    title: string;
    status: ElectionStatus;
    closedAt: string | null;
    publishedAt: string | null;
    tallyHash: string | null;
    resultsVisibility: string;
  };
}

export interface VerifyPayload {
  found: true;
  seq: number;
  castDay: string;
  selections: Array<{
    positionId: string;
    position: string;
    candidates: Array<{ id: string; name: string }>;
    abstained: boolean;
  }>;
}

export interface CastPayload {
  ok: true;
  seq: number;
  castDay: string;
  receipt: string;
  receiptNote: string;
}

/* ------------------------------- admin ---------------------------------- */

export interface AdminElectionRow {
  id: string;
  title: string;
  kind: ElectionKind;
  status: ElectionStatus;
  startsAt: string;
  endsAt: string;
  resultsVisibility: string;
  positions: number;
  candidates: number;
  eligible: number;
  voted: number;
  ballotsCast: number;
  createdAt: string;
}

export interface AdminCandidate extends VoteCandidate {
  status: CandidateStatus;
}

export interface AdminPosition extends Omit<VotePosition, 'candidates'> {
  order: number;
  candidates: AdminCandidate[];
}

export interface AdminElectionDetail {
  id: string;
  title: string;
  description: string | null;
  kind: ElectionKind;
  status: ElectionStatus;
  bannerAssetId: string | null;
  startsAt: string;
  endsAt: string;
  resultsVisibility: string;
  eligibility: {
    roles: string[];
    levelTypes: string[];
    gradeLevels: string[];
    programs: string[];
  };
  lifecycle: {
    rollSealedAt: string | null;
    openedAt: string | null;
    closedAt: string | null;
    publishedAt: string | null;
    tallyHash: string | null;
  };
  turnout: { eligible: number; voted: number; ballotsCast: number };
  positions: AdminPosition[];
  officers: Array<{ id: string; userId: string; role: string; name: string; email: string }>;
  createdAt: string;
}

export interface RollPreview {
  sealed: boolean;
  total: number;
  voted: number;
  withoutLogin: number;
  byRole: Array<{ role: string; count: number }>;
  byLevel: Array<{ levelType: string; count: number }>;
}

export interface AuditPayload {
  electionId: string;
  status: ElectionStatus;
  lifecycle: AdminElectionDetail['lifecycle'];
  consistency: {
    ballotsCast: number;
    ballotsStored: number;
    agrees: boolean;
    votedMarked: number;
    eligibleWithoutLogin: number;
    eligible: number;
  };
  recipe: string;
  privacy: {
    ballotHasVoterColumn: boolean;
    publicChainExposes: string;
    residualRisk: string;
  };
}

/* ------------------------------ presentation ----------------------------- */

export const KIND_LABEL: Record<string, string> = {
  SSG: 'Supreme Student Government',
  FACULTY: 'Faculty',
  PARENT: 'Parents',
  OTHER: 'Campus',
};

export const STATUS_TONE: Record<ElectionStatus, BadgeTone> = {
  DRAFT: 'gray',
  SCHEDULED: 'blue',
  OPEN: 'green',
  CLOSED: 'amber',
  PUBLISHED: 'purple',
  CANCELLED: 'red',
};

export const STATUS_LABEL: Record<ElectionStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  OPEN: 'Voting open',
  CLOSED: 'Closed',
  PUBLISHED: 'Results published',
  CANCELLED: 'Cancelled',
};

export const SCOPE_LABEL: Record<PositionScope, string> = {
  CAMPUS: 'Campus-wide',
  LEVEL: 'Level',
  GRADE: 'Grade level',
  PROGRAM: 'Program',
};

/** The role buckets the roll builder sources from. */
export const ELIGIBLE_ROLES = ['STUDENT', 'FACULTY', 'PARENT'] as const;

/**
 * Reaction glyphs. §10 of the design system forbids emoji in *chrome*; a
 * reaction bar is user-generated content, the same way a name or a slogan is,
 * so the glyph is the message rather than decoration. Recorded as a named
 * exception in docs/agents/DESIGN-SYSTEM.md §9.11.
 */
export const REACTION_GLYPH: Record<string, string> = {
  clap: '👏',
  heart: '❤️',
  tada: '🎉',
  fire: '🔥',
  star: '⭐',
};

export const REACTION_LABEL: Record<string, string> = {
  clap: 'Applause',
  heart: 'Support',
  tada: 'Congratulations',
  fire: 'Exciting',
  star: 'Favourite',
};

/** "President — Grade 7" style scope suffix, or null when campus-wide. */
export function scopeSuffix(position: {
  scope: PositionScope;
  levelType: string | null;
  gradeLevel: string | null;
  program: string | null;
}): string | null {
  if (position.scope === 'CAMPUS') return null;
  const parts = [position.gradeLevel, position.levelType, position.program].filter(Boolean);
  return parts.length ? parts.join(' · ') : SCOPE_LABEL[position.scope];
}
