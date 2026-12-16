'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, ErrorNote, Field, Input, Modal, Select, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { formatPeso } from '@/lib/format';
import { discountValueLabel, feeCategoryLabel, planCodeLabel } from '@/components/finance/status';
import type {
  BulkAssessmentResult,
  BulkPreview,
  Discount,
  FeeItem,
  FinanceAcademicYear,
  FinanceSection,
  PaymentPlan,
  StudentLite,
} from '@/components/finance/types';

type Mode = 'single' | 'bulk';
type BulkScope = 'SECTION' | 'GRADE_LEVEL';

/** Hard cap mirrored from the API — the form refuses past it, the API re-checks. */
const BULK_CAP = 500;

/** Builds assessments — for one student, or swept across a section / grade level (H6). */
export function AssessmentModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<Mode>('single');
  const [students, setStudents] = useState<StudentLite[]>([]);
  const [feeItems, setFeeItems] = useState<FeeItem[]>([]);
  const [studentId, setStudentId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track B §3 (G2/G3): the optional payment plan and discount set ride on
  // the create call — single AND bulk. Both loads fail soft: the pre-plan
  // backend has no such routes and the pickers simply stay hidden rather
  // than blocking the dialog.
  const [plans, setPlans] = useState<PaymentPlan[]>([]);
  const [discounts, setDiscounts] = useState<Discount[]>([]);
  const [planId, setPlanId] = useState('');
  const [discountIds, setDiscountIds] = useState<string[]>([]);

  // Bulk state (H6)
  const [scope, setScope] = useState<BulkScope>('SECTION');
  const [years, setYears] = useState<FinanceAcademicYear[]>([]);
  const [activeYearId, setActiveYearId] = useState('');
  const [sections, setSections] = useState<FinanceSection[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [result, setResult] = useState<BulkAssessmentResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode('single');
    setStudentId('');
    setSelected([]);
    setSearch('');
    setError(null);
    setBusy(false);
    setResult(null);
    setScope('SECTION');
    setSectionId('');
    setGradeLevel('');
    setPreview(null);
    setActiveYearId('');
    setSections([]);
    setPlanId('');
    setDiscountIds([]);
    setPlans([]);
    setDiscounts([]);
    Promise.all([
      api<StudentLite[]>('/students'),
      api<FeeItem[]>('/finance/fee-items?active=true'),
      api<{ activeYearId: string | null; years: FinanceAcademicYear[] }>('/finance/academic-years'),
    ])
      .then(([s, f, y]) => {
        setStudents(s);
        setFeeItems(f);
        setYears(y.years);
        setActiveYearId(y.activeYearId ?? y.years[0]?.id ?? '');
      })
      .catch((e) => setError((e as Error).message));
    // Best-effort loads — no query filter: the active-only cut happens
    // client-side, so the pickers never depend on the routes accepting
    // ?active= like fee-items does.
    api<PaymentPlan[]>('/finance/payment-plans')
      .then((rows) => setPlans(Array.isArray(rows) ? rows : []))
      .catch(() => setPlans([]));
    api<Discount[]>('/finance/discounts')
      .then((rows) => setDiscounts(Array.isArray(rows) ? rows : []))
      .catch(() => setDiscounts([]));
  }, [open]);

  // Sections for the chosen academic year (the bulk scope picker).
  useEffect(() => {
    if (!open || mode !== 'bulk' || !activeYearId) {
      setSections([]);
      return;
    }
    let cancelled = false;
    api<FinanceSection[]>(`/finance/sections?academicYearId=${encodeURIComponent(activeYearId)}`)
      .then((rows) => {
        if (!cancelled) setSections(rows);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, activeYearId]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? feeItems.filter((f) => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q))
      : feeItems;
  }, [feeItems, search]);

  const total = useMemo(
    () =>
      Math.round(
        feeItems.filter((f) => selected.includes(f.id)).reduce((s, f) => s + f.amount, 0) * 100,
      ) / 100,
    [feeItems, selected],
  );

  // Distinct grade levels present in the chosen year's sections.
  const gradeLevels = useMemo(
    () => [...new Set(sections.map((s) => s.gradeLevel))].sort(),
    [sections],
  );

  // Only active plans/discounts belong on a new assessment (fee-items parity).
  const activePlans = useMemo(() => plans.filter((p) => p.active), [plans]);
  const activeDiscounts = useMemo(() => discounts.filter((d) => d.active), [discounts]);

  const selectedSection = sections.find((s) => s.id === sectionId) ?? null;
  const bulkReady =
    mode === 'bulk' &&
    !!activeYearId &&
    (scope === 'SECTION' ? !!sectionId : !!gradeLevel) &&
    selected.length > 0;

  // Dry preview (optional per plan) — same resolution the real run performs.
  useEffect(() => {
    if (!open || mode !== 'bulk' || !activeYearId) {
      setPreview(null);
      return;
    }
    if (scope === 'SECTION' ? !sectionId : !gradeLevel) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({ scope, academicYearId: activeYearId });
    if (scope === 'SECTION' && sectionId) params.set('sectionId', sectionId);
    if (scope === 'GRADE_LEVEL' && gradeLevel) params.set('gradeLevel', gradeLevel);
    api<BulkPreview>(`/finance/assessments/bulk-preview?${params.toString()}`)
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch(() => {
        if (!cancelled) setPreview(null); // preview is best-effort
      });
    return () => {
      cancelled = true;
    };
  }, [open, mode, scope, activeYearId, sectionId, gradeLevel]);

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleDiscount(id: string) {
    setDiscountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit() {
    if (mode === 'single') {
      if (!studentId) {
        setError('Select a student.');
        return;
      }
      if (!selected.length) {
        setError('Select at least one fee item.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await api('/finance/assessments', {
          method: 'POST',
          body: JSON.stringify({
            studentId,
            feeItemIds: selected,
            ...(planId ? { paymentPlanId: planId } : {}),
            ...(discountIds.length ? { discountIds } : {}),
          }),
        });
        onSaved();
        onClose();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }

    // Bulk
    if (!activeYearId) {
      setError('Select an academic year.');
      return;
    }
    if (scope === 'SECTION' && !sectionId) {
      setError('Select a section.');
      return;
    }
    if (scope === 'GRADE_LEVEL' && !gradeLevel) {
      setError('Select a grade level.');
      return;
    }
    if (!selected.length) {
      setError('Select at least one fee item.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<BulkAssessmentResult>('/finance/assessments/bulk', {
        method: 'POST',
        body: JSON.stringify({
          scope,
          ...(scope === 'SECTION' ? { sectionId } : { gradeLevel }),
          academicYearId: activeYearId,
          feeItemIds: selected,
          ...(planId ? { paymentPlanId: planId } : {}),
          ...(discountIds.length ? { discountIds } : {}),
        }),
      });
      setResult(res);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const yearCode = years.find((y) => y.id === activeYearId)?.code ?? '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'single' ? 'New fee charge' : 'Bulk fee charges'}
      sub={
        mode === 'single'
          ? 'Built from the campus fee structure for the active academic year'
          : 'Charge a whole section or grade level in one audited run'
      }
      width="max-w-2xl"
      footer={
        result ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={submit} loading={busy}>
              {mode === 'single' ? 'Create fee charge' : 'Create fee charges'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {result ? (
          <div className="rounded-xl border border-success/30 bg-success/5 px-4 py-4">
            <p className="text-[14px] font-medium text-ink">Bulk assessment complete</p>
            <p className="mt-1 text-[13px] text-ink-2">
              Created <span className="font-medium tabular-nums">{result.created}</span> fee
              charge{result.created === 1 ? '' : 's'} · skipped{' '}
              <span className="font-medium tabular-nums">{result.skipped}</span> already assessed.
            </p>
            <p className="mt-1 text-[12px] text-ink-3">
              The whole run is one audit entry (finance.assessment_bulk) — nothing was duplicated.
            </p>
          </div>
        ) : (
          <>
            <Tabs<Mode>
              value={mode}
              onChange={(next) => {
                setMode(next);
                setError(null);
              }}
              tabs={[
                { value: 'single', label: 'Single student' },
                { value: 'bulk', label: 'Section / grade level' },
              ]}
            />

            {mode === 'single' ? (
              <Field label="Student" required>
                <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                  <option value="">Select a student…</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.person.lastName}, {s.person.firstName}
                      {s.lrn ? ` — ${s.lrn}` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Scope" required>
                    <Select
                      value={scope}
                      onChange={(e) => {
                        setScope(e.target.value as BulkScope);
                        setSectionId('');
                        setGradeLevel('');
                      }}
                    >
                      <option value="SECTION">Whole section</option>
                      <option value="GRADE_LEVEL">Whole grade level</option>
                    </Select>
                  </Field>
                  <Field label="Academic year" required>
                    <Select
                      value={activeYearId}
                      onChange={(e) => {
                        setActiveYearId(e.target.value);
                        setSectionId('');
                        setGradeLevel('');
                      }}
                    >
                      <option value="">Select a year…</option>
                      {years.map((y) => (
                        <option key={y.id} value={y.id}>
                          {y.code}
                          {y.isActive ? ' (active)' : ''}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                {scope === 'SECTION' ? (
                  <Field
                    label="Section"
                    required
                    hint={
                      activeYearId
                        ? 'Only students actively enrolled in this section are charged.'
                        : 'Choose an academic year first.'
                    }
                  >
                    <Select
                      value={sectionId}
                      onChange={(e) => setSectionId(e.target.value)}
                      disabled={!activeYearId}
                    >
                      <option value="">Select a section…</option>
                      {sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.gradeLevel} · {s.name} ({s.enrolled} enrolled)
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <Field
                    label="Grade level"
                    required
                    hint={
                      activeYearId
                        ? 'Charges every actively enrolled student in this level.'
                        : 'Choose an academic year first.'
                    }
                  >
                    <Select
                      value={gradeLevel}
                      onChange={(e) => setGradeLevel(e.target.value)}
                      disabled={!activeYearId}
                    >
                      <option value="">Select a grade level…</option>
                      {gradeLevels.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}

                {bulkReady && preview && (
                  <div
                    className={`rounded-xl border px-4 py-3 text-[13px] ${
                      preview.targets > BULK_CAP
                        ? 'border-warning/30 bg-warning/5 text-ink'
                        : 'border-hairline bg-surface text-ink-2'
                    }`}
                  >
                    {preview.targets > BULK_CAP ? (
                      <>
                        <span className="font-medium">{preview.targets} students</span> would be
                        charged — past the {BULK_CAP}-student limit. Narrow the scope or run it in
                        batches.
                      </>
                    ) : (
                      <>
                        Will create{' '}
                        <span className="font-medium tabular-nums">{preview.targets}</span> new fee
                        charge{preview.targets === 1 ? '' : 's'}
                        {selectedSection && scope === 'SECTION'
                          ? ` in ${selectedSection.gradeLevel} · ${selectedSection.name}`
                          : scope === 'GRADE_LEVEL'
                            ? ` for grade level ${gradeLevel}`
                            : ''}
                        {yearCode ? ` · SY ${yearCode}` : ''}
                        {preview.skipped > 0 && (
                          <>
                            {' '}
                            · <span className="tabular-nums">{preview.skipped}</span> already have
                            one and will be skipped
                          </>
                        )}
                        .
                      </>
                    )}
                  </div>
                )}
              </>
            )}

            <Field label="Fee items" required hint="Only active fee items are shown.">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search fee items"
              />
            </Field>

            <div className="max-h-72 overflow-y-auto rounded-xl border border-hairline">
              {visibleItems.length ? (
                <ul className="divide-y divide-hairline">
                  {visibleItems.map((f) => (
                    <li key={f.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-surface/60">
                        <input
                          type="checkbox"
                          checked={selected.includes(f.id)}
                          onChange={() => toggle(f.id)}
                          className="h-4 w-4 accent-[#0071e3]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] text-ink">{f.name}</span>
                          <span className="block text-[12px] text-ink-3">
                            {feeCategoryLabel(f.category)}
                            {f.gradeLevel ? ` · ${f.gradeLevel}` : ' · all levels'}
                          </span>
                        </span>
                        <span className="shrink-0 text-[14px] tabular-nums text-ink">
                          {formatPeso(f.amount)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 text-center text-[13px] text-ink-3">No fee items match.</p>
              )}
            </div>

            <div className="flex items-center justify-between rounded-xl bg-surface px-4 py-3">
              <span className="text-[13px] text-ink-2">
                {selected.length} item{selected.length === 1 ? '' : 's'} selected
              </span>
              <span className="text-[17px] font-semibold tracking-tight tabular-nums text-ink">
                {formatPeso(total)}
                {mode === 'bulk' && preview && preview.targets > 0 ? ' per student' : ''}
              </span>
            </div>

            {/* Track B §3 (G2): the family's scheme choice, optional. Hidden
                entirely when the campus has no plans yet, so the dialog renders
                unchanged until the office defines one. */}
            {activePlans.length > 0 && (
              <Field
                label="Payment plan"
                hint="Optional — generates the installment schedule on this charge. Changing a plan later only affects NEW assessments."
              >
                <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                  <option value="">No plan — single charge, no schedule</option>
                  {activePlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {planCodeLabel(p.code)} · {p.installmentCount} installment
                      {p.installmentCount === 1 ? '' : 's'}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            {/* Track B §3 (G3): the discount set, optional and multi-select —
                snapshots freeze name + amount onto the charge at issue time.
                PERCENT comes off tuition first; FIXED suits ESC / voucher
                grants. Hidden entirely when the campus has no discounts yet. */}
            {activeDiscounts.length > 0 && (
              <Field
                label="Discounts"
                hint="Snapshotted onto the charge at issue time. PERCENT comes off tuition first; FIXED suits ESC / voucher grants."
              >
                <div className="rounded-xl border border-hairline">
                  <ul className="divide-y divide-hairline">
                    {activeDiscounts.map((d) => (
                      <li key={d.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-surface">
                          <input
                            type="checkbox"
                            checked={discountIds.includes(d.id)}
                            onChange={() => toggleDiscount(d.id)}
                            className="h-4 w-4 accent-ink"
                          />
                          <span className="min-w-0 flex-1 truncate text-[14px] text-ink">
                            {d.name}
                          </span>
                          <span className="shrink-0 text-[13px] tabular-nums text-ink-2">
                            {discountValueLabel(d.kind, d.value)}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              </Field>
            )}
          </>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
