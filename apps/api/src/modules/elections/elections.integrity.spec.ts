import {
  BallotError,
  ballotHash,
  canonicalSelections,
  emptyChainHead,
  generateReceipt,
  HASH_RECIPE,
  matchesLearnerScope,
  personKey,
  safeEqualHex,
  sha256,
  userKey,
  validateSelections,
  verifyChain,
  type BallotPosition,
  type BallotSelection,
  type ChainBallot,
} from './elections.integrity';

/**
 * The election integrity core, tested without a database.
 *
 * These are the guarantees the whole subsystem rests on — one ballot per voter
 * is a database concern (ElectionVoter.hasVoted + @@unique), but "a cast is
 * recorded faithfully", "two identical ballots hash identically", and "any
 * tampering is detectable" are decided entirely by the pure functions here. If
 * one of these tests fails, every chain ever sealed is suspect.
 */

const ELECTION = 'elec_1';

const positions: BallotPosition[] = [
  {
    id: 'pos_president',
    title: 'President',
    maxSelections: 1,
    knownCandidateIds: ['c_ana', 'c_ben', 'c_cara'],
    votableCandidateIds: ['c_ana', 'c_ben', 'c_cara'],
  },
  {
    id: 'pos_council',
    title: 'Council (vote for 2)',
    maxSelections: 2,
    knownCandidateIds: ['c_dan', 'c_eve', 'c_finn'],
    votableCandidateIds: ['c_dan', 'c_eve', 'c_finn'],
  },
];

/* -------------------------------------------------------------------------- */
/* Canonicalisation                                                           */
/* -------------------------------------------------------------------------- */

describe('canonicalSelections', () => {
  it('is order-independent across positions', () => {
    const a = canonicalSelections([
      { positionId: 'pos_council', candidateIds: ['c_dan'] },
      { positionId: 'pos_president', candidateIds: ['c_ana'] },
    ]);
    const b = canonicalSelections([
      { positionId: 'pos_president', candidateIds: ['c_ana'] },
      { positionId: 'pos_council', candidateIds: ['c_dan'] },
    ]);
    expect(a).toBe(b);
  });

  it('is order-independent within a position', () => {
    const a = canonicalSelections([{ positionId: 'pos_council', candidateIds: ['c_eve', 'c_dan'] }]);
    const b = canonicalSelections([{ positionId: 'pos_council', candidateIds: ['c_dan', 'c_eve'] }]);
    expect(a).toBe(b);
  });

  it('de-duplicates, so a doubled pick cannot change the hash', () => {
    const a = canonicalSelections([{ positionId: 'pos_council', candidateIds: ['c_dan', 'c_dan'] }]);
    const b = canonicalSelections([{ positionId: 'pos_council', candidateIds: ['c_dan'] }]);
    expect(a).toBe(b);
  });

  it('distinguishes an abstention from a differing pick', () => {
    const abstain = canonicalSelections([{ positionId: 'pos_president', candidateIds: [] }]);
    const voted = canonicalSelections([{ positionId: 'pos_president', candidateIds: ['c_ana'] }]);
    expect(abstain).not.toBe(voted);
  });
});

/* -------------------------------------------------------------------------- */
/* The hash                                                                   */
/* -------------------------------------------------------------------------- */

describe('ballotHash', () => {
  const base = {
    seq: 1,
    electionId: ELECTION,
    prevHash: '',
    canonical: canonicalSelections([{ positionId: 'pos_president', candidateIds: ['c_ana'] }]),
    receiptHash: sha256('receipt-one'),
    castDay: '2026-10-13',
  };

  it('is deterministic', () => {
    expect(ballotHash(base)).toBe(ballotHash({ ...base }));
  });

  it('is a 64-char sha256 hex digest', () => {
    expect(ballotHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  // Every component must matter. If any of these stops changing the hash, that
  // component has silently dropped out of the recipe and the chain stops
  // detecting the corresponding alteration.
  it.each([
    ['seq', { seq: 2 }],
    ['electionId', { electionId: 'elec_2' }],
    ['prevHash', { prevHash: sha256('something') }],
    ['canonical', { canonical: canonicalSelections([{ positionId: 'pos_president', candidateIds: ['c_ben'] }]) }],
    ['receiptHash', { receiptHash: sha256('receipt-two') }],
    ['castDay', { castDay: '2026-10-14' }],
  ])('changes when %s changes', (_label, patch) => {
    expect(ballotHash({ ...base, ...patch })).not.toBe(ballotHash(base));
  });

  it('cannot be confused by a delimiter appearing inside a component', () => {
    // JSON.stringify escapes the quotes, so a position id that looks like a
    // second component stays one component.
    const sneaky = canonicalSelections([
      { positionId: 'pos_president","c_ben', candidateIds: [] },
    ]);
    const plain = canonicalSelections([{ positionId: 'pos_president', candidateIds: [] }]);
    expect(sneaky).not.toBe(plain);
    expect(ballotHash({ ...base, canonical: sneaky })).not.toBe(ballotHash(base));
  });
});

describe('emptyChainHead', () => {
  it('is bound to the election id', () => {
    expect(emptyChainHead('elec_1')).not.toBe(emptyChainHead('elec_2'));
  });

  it('is reproducible', () => {
    expect(emptyChainHead(ELECTION)).toBe(emptyChainHead(ELECTION));
  });
});

describe('generateReceipt', () => {
  it('produces 128 bits of url-safe text', () => {
    const receipt = generateReceipt();
    expect(receipt).toMatch(/^[A-Za-z0-9_-]+$/);
    // 16 bytes base64url = 22 chars, no padding.
    expect(receipt).toHaveLength(22);
  });

  it('does not repeat across many draws', () => {
    const seen = new Set(Array.from({ length: 500 }, () => generateReceipt()));
    expect(seen.size).toBe(500);
  });
});

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

describe('validateSelections', () => {
  it('accepts a well-formed ballot and returns it de-duplicated', () => {
    const result = validateSelections(
      [
        { positionId: 'pos_president', candidateIds: ['c_ana'] },
        { positionId: 'pos_council', candidateIds: ['c_dan', 'c_eve'] },
      ],
      positions,
    );
    expect(result).toHaveLength(2);
    expect(result.find((s) => s.positionId === 'pos_council')?.candidateIds).toEqual([
      'c_dan',
      'c_eve',
    ]);
  });

  it('allows under-voting and full abstention — these are not errors', () => {
    const result = validateSelections(
      [
        { positionId: 'pos_president', candidateIds: [] },
        { positionId: 'pos_council', candidateIds: ['c_dan'] },
      ],
      positions,
    );
    expect(result).toEqual([
      { positionId: 'pos_president', candidateIds: [] },
      { positionId: 'pos_council', candidateIds: ['c_dan'] },
    ]);
  });

  it('treats a missing candidateIds as an abstention', () => {
    expect(validateSelections([{ positionId: 'pos_president' }], positions)).toEqual([
      { positionId: 'pos_president', candidateIds: [] },
    ]);
  });

  it('rejects a position that is not on the ballot', () => {
    expect(() =>
      validateSelections([{ positionId: 'pos_ghost', candidateIds: [] }], positions),
    ).toThrow(BallotError);
  });

  it('rejects a duplicate position', () => {
    expect(() =>
      validateSelections(
        [
          { positionId: 'pos_president', candidateIds: ['c_ana'] },
          { positionId: 'pos_president', candidateIds: ['c_ben'] },
        ],
        positions,
      ),
    ).toThrow(/duplicate selection/);
  });

  it('rejects a duplicate candidate in one position', () => {
    expect(() =>
      validateSelections([{ positionId: 'pos_council', candidateIds: ['c_dan', 'c_dan'] }], positions),
    ).toThrow(/duplicate candidate/);
  });

  it('rejects over-voting past maxSelections', () => {
    expect(() =>
      validateSelections([{ positionId: 'pos_president', candidateIds: ['c_ana', 'c_ben'] }], positions),
    ).toThrow(/at most 1 selection/);
  });

  it('rejects a candidate who is not running for that position', () => {
    // c_dan is a real candidate — just not for President.
    expect(() =>
      validateSelections([{ positionId: 'pos_president', candidateIds: ['c_dan'] }], positions),
    ).toThrow(/not running for/);
  });

  it('distinguishes a withdrawn candidate from an unknown one', () => {
    const withWithdrawn: BallotPosition[] = [
      { ...positions[0], votableCandidateIds: ['c_ana', 'c_ben'] },
    ];
    expect(() =>
      validateSelections([{ positionId: 'pos_president', candidateIds: ['c_cara'] }], withWithdrawn),
    ).toThrow(/no longer on the ballot/);
  });

  it('rejects a non-array payload', () => {
    expect(() => validateSelections({ positionId: 'pos_president' }, positions)).toThrow(
      /must be an array/,
    );
    expect(() => validateSelections(null, positions)).toThrow(/must be an array/);
  });

  it('rejects non-string candidate ids', () => {
    expect(() =>
      validateSelections([{ positionId: 'pos_president', candidateIds: [42] }], positions),
    ).toThrow(/must all be strings/);
  });
});

/* -------------------------------------------------------------------------- */
/* Chain verification                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Builds a real chain with the real functions. A hand-written fixture would
 * prove only that the verifier agrees with itself; this proves the writer and
 * the verifier agree.
 */
function buildChain(ballots: BallotSelection[][]): ChainBallot[] {
  let prevHash = '';
  return ballots.map((selections, index) => {
    const seq = index + 1;
    const receiptHash = sha256(`receipt-${seq}`);
    const castDay = '2026-10-13';
    const hash = ballotHash({
      seq,
      electionId: ELECTION,
      prevHash,
      canonical: canonicalSelections(selections),
      receiptHash,
      castDay,
    });
    const ballot: ChainBallot = { seq, prevHash, hash, receiptHash, castDay, selections };
    prevHash = hash;
    return ballot;
  });
}

const THREE_BALLOTS: BallotSelection[][] = [
  [{ positionId: 'pos_president', candidateIds: ['c_ana'] }],
  [{ positionId: 'pos_president', candidateIds: ['c_ben'] }],
  [{ positionId: 'pos_president', candidateIds: ['c_ana'] }, { positionId: 'pos_council', candidateIds: ['c_dan', 'c_eve'] }],
];

describe('verifyChain', () => {
  it('accepts an untouched chain and reports its head', () => {
    const chain = buildChain(THREE_BALLOTS);
    const verdict = verifyChain(ELECTION, chain);
    expect(verdict.valid).toBe(true);
    expect(verdict.ballotCount).toBe(3);
    expect(verdict.head).toBe(chain[2].hash);
  });

  it('seals an empty election to the election-bound head', () => {
    const verdict = verifyChain(ELECTION, []);
    expect(verdict.valid).toBe(true);
    expect(verdict.ballotCount).toBe(0);
    expect(verdict.head).toBe(emptyChainHead(ELECTION));
  });

  it('verifies regardless of the order rows come back in', () => {
    const shuffled = [...buildChain(THREE_BALLOTS)].reverse();
    expect(verifyChain(ELECTION, shuffled).valid).toBe(true);
  });

  it('detects a deleted ballot', () => {
    const chain = buildChain(THREE_BALLOTS);
    const verdict = verifyChain(ELECTION, [chain[0], chain[2]]);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAtSeq).toBe(2);
    expect(verdict.reason).toMatch(/removed or renumbered/);
  });

  it('detects a renumbered ballot', () => {
    const chain = buildChain(THREE_BALLOTS);
    chain[1] = { ...chain[1], seq: 7 };
    expect(verifyChain(ELECTION, chain).valid).toBe(false);
  });

  it('detects an altered vote — the voter’s own choice rewritten', () => {
    const chain = buildChain(THREE_BALLOTS);
    chain[1] = {
      ...chain[1],
      selections: [{ positionId: 'pos_president', candidateIds: ['c_cara'] }],
    };
    const verdict = verifyChain(ELECTION, chain);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAtSeq).toBe(2);
    expect(verdict.reason).toMatch(/altered after it was cast/);
  });

  it('detects a severed link', () => {
    const chain = buildChain(THREE_BALLOTS);
    chain[2] = { ...chain[2], prevHash: sha256('forged-predecessor') };
    const verdict = verifyChain(ELECTION, chain);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAtSeq).toBe(3);
    expect(verdict.reason).toMatch(/does not link/);
  });

  it('detects a swapped sequence number, because seq is inside the hash', () => {
    const chain = buildChain(THREE_BALLOTS);
    const forging = { ...chain[0], seq: 2 };
    expect(verifyChain(ELECTION, [forging, chain[1], chain[2]]).valid).toBe(false);
  });

  it('rejects a chain whose first ballot is not seq 1', () => {
    const chain = buildChain(THREE_BALLOTS).slice(1);
    const verdict = verifyChain(ELECTION, chain);
    expect(verdict.valid).toBe(false);
    expect(verdict.brokenAtSeq).toBe(1);
  });

  it('rejects a hash minted for a different election', () => {
    const other = buildChain(THREE_BALLOTS).map((ballot) => ({
      ...ballot,
      hash: ballotHash({
        seq: ballot.seq,
        electionId: 'elec_2',
        prevHash: ballot.prevHash,
        canonical: canonicalSelections(ballot.selections as BallotSelection[]),
        receiptHash: ballot.receiptHash,
        castDay: ballot.castDay,
      }),
    }));
    expect(verifyChain(ELECTION, other).valid).toBe(false);
  });

  it('publishes a recipe, so an auditor can recompute without this codebase', () => {
    expect(HASH_RECIPE).toContain('prevHash');
    expect(HASH_RECIPE).toMatch(/^sha256\(JSON\.stringify\(\[/);
  });
});

/* -------------------------------------------------------------------------- */
/* Identity keys                                                              */
/* -------------------------------------------------------------------------- */

describe('identity keys', () => {
  it('namespaces people and accounts so the two can never collide', () => {
    expect(personKey('abc')).toBe('p:abc');
    expect(userKey('abc')).toBe('u:abc');
    expect(personKey('abc')).not.toBe(userKey('abc'));
  });
});

/* -------------------------------------------------------------------------- */
/* Eligibility scoping                                                        */
/* -------------------------------------------------------------------------- */

describe('matchesLearnerScope', () => {
  const jhs = { levelType: 'JHS', gradeLevel: 'G7', program: null };

  it('narrows by level when the axis is populated', () => {
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: ['JHS'],
        eligibleGradeLevels: [],
        eligiblePrograms: [],
      }),
    ).toBe(true);
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: ['SHS'],
        eligibleGradeLevels: [],
        eligiblePrograms: [],
      }),
    ).toBe(false);
  });

  // The single most dangerous possible misreading: an empty array is "no
  // narrowing", never "nobody". Asserted rather than assumed.
  it('treats an empty axis as no narrowing, never as nobody', () => {
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: [],
        eligibleGradeLevels: [],
        eligiblePrograms: [],
      }),
    ).toBe(true);
  });

  it('narrows by grade and by program', () => {
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: [],
        eligibleGradeLevels: ['G7'],
        eligiblePrograms: [],
      }),
    ).toBe(true);
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: [],
        eligibleGradeLevels: ['G8'],
        eligiblePrograms: [],
      }),
    ).toBe(false);
    expect(
      matchesLearnerScope(
        { levelType: 'COLLEGE', gradeLevel: '1st Year', program: 'BSIT' },
        { eligibleLevelTypes: ['COLLEGE'], eligibleGradeLevels: [], eligiblePrograms: ['BSIT'] },
      ),
    ).toBe(true);
  });

  it('requires every populated axis to agree', () => {
    expect(
      matchesLearnerScope(jhs, {
        eligibleLevelTypes: ['JHS'],
        eligibleGradeLevels: ['G8'],
        eligiblePrograms: [],
      }),
    ).toBe(false);
  });

  it('does not match a section with no program against a program-narrowed election', () => {
    expect(
      matchesLearnerScope(
        { levelType: 'JHS', gradeLevel: 'G7', program: null },
        { eligibleLevelTypes: [], eligibleGradeLevels: [], eligiblePrograms: ['STEM'] },
      ),
    ).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Constant-time compare                                                      */
/* -------------------------------------------------------------------------- */

describe('safeEqualHex', () => {
  it('compares equal digests', () => {
    expect(safeEqualHex(sha256('a'), sha256('a'))).toBe(true);
  });

  it('rejects different digests', () => {
    expect(safeEqualHex(sha256('a'), sha256('b'))).toBe(false);
  });

  it('rejects differing lengths without throwing', () => {
    // timingSafeEqual throws on a length mismatch, which is why this guards.
    expect(safeEqualHex('ab', 'abcd')).toBe(false);
  });
});
