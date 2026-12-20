'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, EmptyState, ErrorNote, Field, Modal, Select, TBody, TD, TH, THead, TR, Table, TableWrap } from '@/components/ui';
import { api } from '@/lib/api';

/**
 * The promote wizard (Wave 6 parity): carries returning learners from one
 * school year into the next. Dry-run first — the plan shows who would move
 * and who would be skipped with a reason — then commits. A commit creates one
 * PROMOTION-sourced enrollment per learner, links it to the prior enrollment
 * (walkable chain), and writes a PROMOTED movement per learner.
 */

interface PromotePlan {
  dryRun: boolean;
  fromAcademicYear: { id: string; code: string };
  toAcademicYear: { id: string; code: string };
  wouldPromote: Array<{
    studentId: string;
    name: string;
    fromGrade: string;
    toGrade: string;
    sectionId: string | null;
  }>;
  skipped: Array<{ studentId: string; name: string; reason: string }>;
}

interface PromoteResult extends PromotePlan {
  dryRun: boolean;
  promoted: Array<{
    studentId: string;
    name: string;
    fromGrade: string;
    toGrade: string;
    sectionId: string;
    enrollmentId: string;
  }>;
}

/** Human wording for the skip reasons the API returns. */
const REASON_LABELS: Record<string, string> = {
  GRADUATED: 'Graduated',
  UNSUPPORTED_GRADE: 'Grade not on the promote ladder',
  ALREADY_ENROLLED: 'Already enrolled in the target year',
  NO_SECTION: 'No section in the target grade',
  SECTION_FULL: 'Target section full',
  SECTION_GRADE_MISMATCH: 'Pinned section is another grade',
  TRANSFERRED_OUT: 'Transferred out',
  DROPPED: 'Dropped',
};

export function PromoteWizard({
  open,
  onClose,
  years,
  fromYearId,
  onPromoted,
}: {
  open: boolean;
  onClose: () => void;
  years: Array<{ id: string; code: string }>;
  /** The year the console currently shows — the default "from". */
  fromYearId: string;
  /** Called after a successful commit so the console refreshes its feeds. */
  onPromoted: () => void;
}) {

  const [toYearId, setToYearId] = useState('');
  const [plan, setPlan] = useState<PromotePlan | null>(null);
  const [result, setResult] = useState<PromoteResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset whenever the wizard opens.
  useEffect(() => {
    if (!open) return;
    setToYearId('');
    setPlan(null);
    setResult(null);
    setError(null);
  }, [open]);

  const fromYear = years.find((y) => y.id === fromYearId);

  async function runDry() {
    if (!fromYearId || !toYearId) {
      setError('Choose the school year to promote into.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = await api<PromotePlan>('/enrollment/promote', {
        method: 'POST',
        body: JSON.stringify({ fromAcademicYearId: fromYearId, toAcademicYearId: toYearId, dryRun: true }),
      });
      setPlan(payload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await api<PromoteResult>('/enrollment/promote', {
        method: 'POST',
        body: JSON.stringify({ fromAcademicYearId: fromYearId, toAcademicYearId: toYearId, dryRun: false }),
      });
      setResult(payload);
      setPlan(null);
      onPromoted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="Promote learners"
      sub="Dry-run first — review who moves and who is skipped, then commit."
      width="max-w-2xl"
      footer={
        result ? (
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        ) : plan ? (
          <>
            <Button variant="secondary" onClick={() => setPlan(null)} disabled={busy}>
              Back
            </Button>
            <Button
              loading={busy}
              disabled={plan.wouldPromote.length === 0}
              onClick={() => void commit()}
            >
              Promote {plan.wouldPromote.length} learner{plan.wouldPromote.length === 1 ? '' : 's'}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void runDry()}>
              Run dry-run
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {error && <ErrorNote>{error}</ErrorNote>}

        {result ? (
          <>
            <div className="rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-ink">
              Promoted {result.promoted.length} learner{result.promoted.length === 1 ? '' : 's'} from SY{' '}
              {result.fromAcademicYear.code} into SY {result.toAcademicYear.code}. Each move is recorded
              in the movement ledger.
            </div>
            {result.promoted.length > 0 && (
              <TableWrap className="rounded-xl border border-line">
                <Table>
                  <THead>
                    <TR>
                      <TH>Learner</TH>
                      <TH className="text-center">Move</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {result.promoted.map((row) => (
                      <TR key={row.studentId}>
                        <TD className="font-medium">{row.name}</TD>
                        <TD className="text-center">
                          <Badge tone="green">
                            {row.fromGrade} → {row.toGrade}
                          </Badge>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            )}
            {result.skipped.length > 0 && (
              <p className="text-[13px] text-ink-2">
                {result.skipped.length} learner{result.skipped.length === 1 ? '' : 's'} skipped —{' '}
                {REASON_LABELS[result.skipped[0].reason] ?? result.skipped[0].reason}
                {result.skipped.length > 1 ? ' and others' : ''}.
              </p>
            )}
          </>
        ) : plan ? (
          <>
            <div className="rounded-xl bg-surface px-4 py-3 text-[13px] text-ink-2">
              Dry run for SY {plan.fromAcademicYear.code} → SY {plan.toAcademicYear.code}:{' '}
              <span className="font-semibold text-ink">{plan.wouldPromote.length}</span> would promote,{' '}
              <span className="font-semibold text-ink">{plan.skipped.length}</span> skipped. Seats are
              assigned to the emptiest section of the target grade; nothing is saved yet.
            </div>
            {plan.wouldPromote.length > 0 ? (
              <TableWrap className="max-h-72 rounded-xl border border-line overflow-y-auto">
                <Table>
                  <THead>
                    <TR>
                      <TH>Learner</TH>
                      <TH className="text-center">Move</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {plan.wouldPromote.map((row) => (
                      <TR key={row.studentId}>
                        <TD className="font-medium">{row.name}</TD>
                        <TD className="text-center">
                          <Badge tone="gray">
                            {row.fromGrade} → {row.toGrade}
                          </Badge>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            ) : (
              <EmptyState icon="users" title="Nobody to promote" body="Every learner was skipped — see the reasons below." />
            )}
            {plan.skipped.length > 0 && (
              <div className="max-h-44 overflow-y-auto rounded-xl border border-line">
                {plan.skipped.map((row, index) => (
                  <div
                    key={`${row.studentId}-${index}`}
                    className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 text-[13px] last:border-0"
                  >
                    <span className="font-medium text-ink">{row.name}</span>
                    <span className="text-ink-2">{REASON_LABELS[row.reason] ?? row.reason}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <Field label="Promote from" required>
              <Select value={fromYearId} disabled>
                {years.map((year) => (
                  <option key={year.id} value={year.id}>
                    SY {year.code}
                    {year.id === fromYearId ? ' (current view)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Promote into"
              required
              hint={
                fromYear
                  ? `Learners of SY ${fromYear.code} continue into this year.`
                  : undefined
              }
            >
              <Select value={toYearId} onChange={(event) => setToYearId(event.target.value)}>
                <option value="">Choose…</option>
                {years
                  .filter((year) => year.id !== fromYearId)
                  .map((year) => (
                    <option key={year.id} value={year.id}>
                      SY {year.code}
                    </option>
                  ))}
              </Select>
            </Field>
            <p className="text-[13px] text-ink-2">
              G1–G11 follow the DepEd ordinal ladder; G12 graduates; college and kindergarten grades
              are skipped unless a grade-map override says otherwise. Learners already enrolled in the
              target year are skipped, never duplicated.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
