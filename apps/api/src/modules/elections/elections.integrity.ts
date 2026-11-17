import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The pure half of the election integrity algorithm.
 *
 * Everything here is deterministic and free of I/O so it can be unit-tested and,
 * more importantly, so the hash recipe is reproducible by anyone auditing a
 * chain. If you change a function in this file, you invalidate every chain ever
 * sealed with it — treat it as frozen once an election has been published.
 *
 * Design notes live in docs/agents/SESSION-STATE.md (election-integrity note).
 */

export interface BallotSelection {
  positionId: string;
  candidateIds: string[];
}

/** A position as the validator needs to see it. */
export interface BallotPosition {
  id: string;
  title: string;
  maxSelections: number;
  /** Every candidate id the position has, whatever its status. */
  knownCandidateIds: string[];
  /** Candidate ids a vote may actually be cast for (status ACTIVE). */
  votableCandidateIds: string[];
}

export class BallotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BallotError';
  }
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * The published recipe. Returned verbatim by GET /elections/:id/audit so an
 * auditor can recompute a chain with `openssl` and no access to this codebase.
 *
 * JSON.stringify is the canonicaliser: it escapes any `|` or quote inside a
 * component, so the encoding is unambiguous without a delimiter to collide on.
 */
export const HASH_RECIPE =
  'sha256(JSON.stringify([seq, electionId, prevHash, canonicalSelections, receiptHash, castDay]))';

/**
 * A one-time voter receipt: 128 bits, url-safe.
 *
 * Shown to the voter exactly once and never stored — only its SHA-256 is kept,
 * so possession of this string is the only way to find the ballot it belongs to.
 */
export function generateReceipt(): string {
  return randomBytes(16).toString('base64url');
}

/**
 * Canonical form of a ballot's selections, and the thing that gets hashed.
 *
 * Order-independent by construction: positions are sorted by id and each
 * position's candidate list is de-duplicated and sorted. Two requests carrying
 * the same votes in a different order therefore produce the SAME hash, which is
 * what makes the chain reproducible rather than merely recorded.
 */
export function canonicalSelections(selections: BallotSelection[]): string {
  const normalised = selections
    .map((selection) => ({
      positionId: selection.positionId,
      candidateIds: [...new Set(selection.candidateIds)].sort(),
    }))
    .sort((a, b) => (a.positionId < b.positionId ? -1 : a.positionId > b.positionId ? 1 : 0));
  return JSON.stringify(normalised);
}

export interface BallotHashInput {
  seq: number;
  electionId: string;
  /** Hash of the previous ballot, or '' for the first. */
  prevHash: string;
  canonical: string;
  receiptHash: string;
  /** Day only (YYYY-MM-DD). A precise instant must never enter the public chain. */
  castDay: string;
}

export function ballotHash(input: BallotHashInput): string {
  return sha256(
    JSON.stringify([
      input.seq,
      input.electionId,
      input.prevHash,
      input.canonical,
      input.receiptHash,
      input.castDay,
    ]),
  );
}

/**
 * Head of an election that was closed with zero ballots. Bound to the election
 * id so a hash from one election cannot be presented as another's, and so
 * "closed empty" still seals to a real, checkable value.
 */
export function emptyChainHead(electionId: string): string {
  return sha256(JSON.stringify([0, electionId, '', '[]', '', '']));
}

/* ------------------------------------------------------------------------- */
/* Identity keys                                                             */
/* ------------------------------------------------------------------------- */

/*
 * Both keys exist for the same reason: Postgres treats NULLs as DISTINCT in a
 * unique index, so a `@@unique` over the nullable pair (personId, userId) would
 * silently fail to constrain the most common case — two learners, both with a
 * null userId. A single non-nullable string is the constraint that actually
 * bites.
 */

/** `p:<personId>` — a learner or parent, who always have a Person row. */
export function personKey(personId: string): string {
  return `p:${personId}`;
}

/** `u:<userId>` — a staff account, which has no Person row at all. */
export function userKey(userId: string): string {
  return `u:${userId}`;
}

/* ------------------------------------------------------------------------- */
/* Ballot validation                                                         */
/* ------------------------------------------------------------------------- */

/**
 * Validates a cast against the live ballot and returns the canonical, de-duped
 * selections that will be stored and hashed.
 *
 * Rejections are loud rather than silently trimmed: a selection the client was
 * not entitled to send is a bug or an attack, and quietly dropping it would make
 * the voter's receipt disagree with what they saw on screen.
 *
 * Under-voting is DELIBERATELY allowed — selecting fewer candidates than
 * `maxSelections`, or none at all for a position, is an abstention. It is
 * recorded and counted as a blank for that position.
 */
export function validateSelections(
  raw: unknown,
  positions: BallotPosition[],
): BallotSelection[] {
  if (!Array.isArray(raw)) {
    throw new BallotError('selections must be an array of { positionId, candidateIds }');
  }

  const byId = new Map(positions.map((position) => [position.id, position]));
  const seenPositions = new Set<string>();
  const out: BallotSelection[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      throw new BallotError('each selection must be an object');
    }
    const { positionId, candidateIds } = entry as {
      positionId?: unknown;
      candidateIds?: unknown;
    };

    if (typeof positionId !== 'string' || !positionId) {
      throw new BallotError('each selection needs a positionId');
    }
    const position = byId.get(positionId);
    if (!position) {
      throw new BallotError(`"${positionId}" is not a position on this ballot`);
    }
    if (seenPositions.has(positionId)) {
      throw new BallotError(`duplicate selection for position "${position.title}"`);
    }
    seenPositions.add(positionId);

    if (candidateIds === undefined || candidateIds === null) {
      out.push({ positionId, candidateIds: [] });
      continue;
    }
    if (!Array.isArray(candidateIds)) {
      throw new BallotError(`candidateIds for "${position.title}" must be an array`);
    }
    if (candidateIds.some((id) => typeof id !== 'string')) {
      throw new BallotError(`candidateIds for "${position.title}" must all be strings`);
    }

    const picked = candidateIds as string[];
    if (new Set(picked).size !== picked.length) {
      throw new BallotError(`duplicate candidate in position "${position.title}"`);
    }
    if (picked.length > position.maxSelections) {
      throw new BallotError(
        `"${position.title}" allows at most ${position.maxSelections} selection(s)`,
      );
    }
    for (const candidateId of picked) {
      // Distinguish "not on this position" from "withdrawn" — the voter can act
      // on the second ("that candidate pulled out") but not on the first.
      if (!position.knownCandidateIds.includes(candidateId)) {
        throw new BallotError(`a selected candidate is not running for "${position.title}"`);
      }
      if (!position.votableCandidateIds.includes(candidateId)) {
        throw new BallotError(`a candidate for "${position.title}" is no longer on the ballot`);
      }
    }

    out.push({ positionId, candidateIds: picked });
  }

  return out;
}

/* ------------------------------------------------------------------------- */
/* Chain verification                                                        */
/* ------------------------------------------------------------------------- */

export interface ChainBallot {
  seq: number;
  prevHash: string;
  hash: string;
  receiptHash: string;
  castDay: string;
  selections: unknown;
}

export interface ChainVerdict {
  valid: boolean;
  /** Where the chain first breaks, if it does. */
  brokenAtSeq?: number;
  reason?: string;
  head: string;
  ballotCount: number;
}

/**
 * Recomputes an entire chain from its ballots and reports the first place it
 * fails to hold together.
 *
 * This is what makes tampering EVIDENT rather than merely forbidden: deleting a
 * row, editing a vote, or swapping two ballots all break the link at the point
 * of change and at every ballot after it.
 */
export function verifyChain(electionId: string, ballots: ChainBallot[]): ChainVerdict {
  const ordered = [...ballots].sort((a, b) => a.seq - b.seq);
  let prevHash = '';
  let expectedSeq = 1;

  for (const ballot of ordered) {
    if (ballot.seq !== expectedSeq) {
      return {
        valid: false,
        brokenAtSeq: expectedSeq,
        reason: `expected ballot #${expectedSeq} but found #${ballot.seq} — a ballot was removed or renumbered`,
        head: prevHash,
        ballotCount: ordered.length,
      };
    }
    if (ballot.prevHash !== prevHash) {
      return {
        valid: false,
        brokenAtSeq: ballot.seq,
        reason: `ballot #${ballot.seq} does not link to the previous ballot`,
        head: prevHash,
        ballotCount: ordered.length,
      };
    }

    let canonical: string;
    try {
      canonical = canonicalSelections(ballot.selections as BallotSelection[]);
    } catch {
      return {
        valid: false,
        brokenAtSeq: ballot.seq,
        reason: `ballot #${ballot.seq} has unreadable selections`,
        head: prevHash,
        ballotCount: ordered.length,
      };
    }

    const recomputed = ballotHash({
      seq: ballot.seq,
      electionId,
      prevHash: ballot.prevHash,
      canonical,
      receiptHash: ballot.receiptHash,
      castDay: ballot.castDay,
    });

    if (recomputed !== ballot.hash) {
      return {
        valid: false,
        brokenAtSeq: ballot.seq,
        reason: `ballot #${ballot.seq} was altered after it was cast — its stored hash does not match its contents`,
        head: prevHash,
        ballotCount: ordered.length,
      };
    }
    prevHash = ballot.hash;
    expectedSeq += 1;
  }

  return {
    valid: true,
    head: ordered.length ? prevHash : emptyChainHead(electionId),
    ballotCount: ordered.length,
  };
}

/** Constant-time compare, for anything that checks a secret against a stored digest. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/* ------------------------------------------------------------------------- */
/* Eligibility scoping                                                       */
/* ------------------------------------------------------------------------- */

export interface ScopeAxis {
  levelType?: string | null;
  gradeLevel?: string | null;
  program?: string | null;
}

export interface ElectionScope {
  eligibleLevelTypes: string[];
  eligibleGradeLevels: string[];
  eligiblePrograms: string[];
}

/**
 * Does a learner's section fall inside the election's eligibility window?
 *
 * An EMPTY array on an axis means "no narrowing on this axis", never "nobody" —
 * the most dangerous possible misreading, so it is spelled out here and asserted
 * in the tests.
 *
 * These axes narrow LEARNERS only. Faculty and parents are included on their
 * role alone: a teacher is not "in" a grade level, and schools run staff and
 * parent voting campus-wide. See buildRoll() in the service.
 */
export function matchesLearnerScope(axis: ScopeAxis, scope: ElectionScope): boolean {
  if (
    scope.eligibleLevelTypes.length > 0 &&
    !scope.eligibleLevelTypes.includes(axis.levelType ?? '')
  ) {
    return false;
  }
  if (
    scope.eligibleGradeLevels.length > 0 &&
    !scope.eligibleGradeLevels.includes(axis.gradeLevel ?? '')
  ) {
    return false;
  }
  if (scope.eligiblePrograms.length > 0 && !scope.eligiblePrograms.includes(axis.program ?? '')) {
    return false;
  }
  return true;
}
