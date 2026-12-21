'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  ErrorNote,
  Field,
  Modal,
  Select,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Textarea,
} from '@/components/ui';
import { api } from '@/lib/api';

/**
 * WP-E bulk student import — a 3-step wizard over POST /enrollment/import:
 *
 *   1. paste the CSV (column help inline, optional default section)
 *   2. dry-run validation — per-row statuses and errors, nothing written
 *   3. commit + results summary
 *
 * The API owns every rule (grammar, age sanity, section resolution, duplicate
 * guards); this component only renders its report, so the preview a registrar
 * approves is the same data the commit re-validates server-side.
 *
 * Verbatim port from the legacy StudentImport.tsx (item #14, C13) — every
 * primitive it renders (Modal/Field/Textarea/Select/StatCard/Table bits/
 * ErrorNote) exists in this repo's ui.tsx unchanged, so the registrar's
 * muscle memory carries over exactly.
 */

export interface ImportSectionOption {
  id: string;
  name: string;
  gradeLevel: string;
  enrolled: number;
  capacity: number;
}

/** Mirrors the importStudents() response — dry run and commit share the shape. */
interface ImportReport {
  dryRun: boolean;
  academicYear: { id: string; code: string };
  created: number;
  rows: Array<{ row: number; name: string; ok: boolean; error: string | null; sectionName: string | null }>;
  failed: Array<{ row: number; error: string }>;
  summary: { total: number; valid: number; invalid: number };
}

const SAMPLE_CSV = [
  'last_name,first_name,middle_name,sex,birthdate,grade_level,section_name',
  'Dela Cruz,Juan,Reyes,M,2012-05-01,7,7 - Sampaguita',
  'Reyes,Maria,Santos,F,2013-01-15,7,7 - Ilang-Ilang',
  'Santos,Pedro,,M,2009-08-30,11,11 - STEM 1',
].join('\n');

const COLUMN_HELP: Array<{ column: string; required: boolean; hint: string }> = [
  { column: 'last_name', required: true, hint: 'Surname' },
  { column: 'first_name', required: true, hint: 'Given name' },
  { column: 'middle_name', required: false, hint: 'Optional' },
  { column: 'sex', required: true, hint: 'M / F / Male / Female' },
  { column: 'birthdate', required: true, hint: 'YYYY-MM-DD (ages 3–25)' },
  { column: 'grade_level', required: true, hint: 'Number, e.g. 7 or 11' },
  { column: 'section_name', required: false, hint: 'Matched within the school year; blank uses the default section' },
];

export function StudentImport({
  open,
  onClose,
  academicYearId,
  academicYearCode,
  sections,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  academicYearId: string;
  academicYearCode: string;
  sections: ImportSectionOption[];
  onImported: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [csv, setCsv] = useState('');
  const [defaultSectionId, setDefaultSectionId] = useState('');
  const [preview, setPreview] = useState<ImportReport | null>(null);
  const [result, setResult] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setStep(1);
    setCsv('');
    setDefaultSectionId('');
    setPreview(null);
    setResult(null);
    setBusy(false);
    setError(null);
  }

  function close() {
    if (busy) return;
    reset();
    onClose();
  }

  async function runImport(dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      const report = await api<ImportReport>('/enrollment/import', {
        method: 'POST',
        body: JSON.stringify({
          csv,
          dryRun,
          academicYearId,
          ...(defaultSectionId ? { defaultSectionId } : {}),
        }),
      });
      if (dryRun) {
        setPreview(report);
        setStep(2);
      } else {
        setResult(report);
        setStep(3);
        onImported();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const validCount = (step === 3 ? result : preview)?.summary.valid ?? 0;

  return (
    <Modal
      open={open}
      onClose={close}
      title="Import students"
      sub={
        step === 1
          ? `Paste a CSV of new learners to enrol into SY ${academicYearCode}.`
          : step === 2
            ? 'Validation preview — nothing has been written yet.'
            : 'Import finished.'
      }
      width="max-w-2xl"
      footer={
        step === 1 ? (
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button loading={busy} disabled={!csv.trim()} onClick={() => runImport(true)}>
              <Icon name="check" className="h-4 w-4" />
              Validate rows
            </Button>
          </>
        ) : step === 2 ? (
          <>
            <Button variant="secondary" onClick={() => setStep(1)} disabled={busy}>
              Back
            </Button>
            <Button loading={busy} disabled={validCount === 0} onClick={() => runImport(false)}>
              <Icon name="upload" className="h-4 w-4" />
              Import {validCount || ''} {validCount === 1 ? 'learner' : 'learners'}
            </Button>
          </>
        ) : (
          <Button onClick={close}>Done</Button>
        )
      }
    >
      {step === 1 && (
        <div className="space-y-4">
          <Field
            label="Learner CSV"
            required
            hint="One learner per line. A header row is optional — it is detected and skipped."
          >
            <Textarea
              value={csv}
              onChange={(e) => setCsv(e.target.value)}
              rows={9}
              spellCheck={false}
              className="font-mono text-[12.5px] leading-relaxed"
              placeholder={SAMPLE_CSV}
              aria-label="Learner CSV paste box"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => setCsv(SAMPLE_CSV)}>
              <Icon name="sparkle" className="h-4 w-4" />
              Load sample
            </Button>
            <span className="text-[12px] text-ink-3">
              {csv.trim() ? `${csv.trim().split(/\r\n|\r|\n/).filter((l) => l.trim()).length} lines pasted` : 'Paste or type the rows below'}
            </span>
          </div>

          <div className="rounded-xl border border-hairline px-4 py-3">
            <p className="mb-2 text-[12px] font-medium uppercase tracking-[0.08em] text-ink-3">Columns</p>
            <dl className="space-y-1.5 text-[13px]">
              {COLUMN_HELP.map(({ column, required, hint }) => (
                <div key={column} className="flex items-baseline justify-between gap-4">
                  <dt className="font-mono text-[12px] text-ink">
                    {column}
                    {required && <span className="ml-0.5 text-danger">*</span>}
                  </dt>
                  <dd className="text-right text-[12px] text-ink-3">{hint}</dd>
                </div>
              ))}
            </dl>
          </div>

          <Field
            label="Default section"
            hint="Receives rows whose section_name is blank or matched nothing in this school year."
          >
            <Select value={defaultSectionId} onChange={(e) => setDefaultSectionId(e.target.value)}>
              <option value="">None — require a section on every row</option>
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.gradeLevel} · {section.name} ({section.enrolled}/{section.capacity})
                </option>
              ))}
            </Select>
          </Field>

          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      )}

      {step === 2 && preview && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Rows pasted" value={preview.summary.total} icon="docText" />
            <StatCard label="Ready" value={preview.summary.valid} icon="checkCircle" />
            <StatCard label="With errors" value={preview.summary.invalid} icon="alertCircle" />
          </div>

          {preview.summary.invalid > 0 && (
            <p className="text-[13px] text-ink-2">
              Rows with errors are skipped at import — the rest can go through now. Fix the file and
              re-validate to include them.
            </p>
          )}

          <TableWrap className="max-h-80 overflow-y-auto">
            <Table>
              <THead>
                <TR>
                  <TH className="w-12">Row</TH>
                  <TH>Learner</TH>
                  <TH>Section</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {preview.rows.map((row) => (
                  <TR key={row.row}>
                    <TD className="text-ink-3 tabular-nums">{row.row}</TD>
                    <TD className="font-medium text-ink">{row.name}</TD>
                    <TD className="text-ink-2">{row.sectionName ?? '—'}</TD>
                    <TD>
                      {row.ok ? (
                        <Badge tone="green">ok</Badge>
                      ) : (
                        <div className="max-w-[280px]">
                          <Badge tone="red">error</Badge>
                          <p className="mt-1 text-[12px] text-danger">{row.error}</p>
                        </div>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>

          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      )}

      {step === 3 && result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <StatCard
              label="Created"
              value={result.created}
              icon="checkCircle"
              hint={`Enrolled into SY ${result.academicYear.code}`}
            />
            <StatCard label="Failed" value={result.failed.length} icon="alertCircle" />
          </div>

          {result.failed.length > 0 ? (
            <div>
              <p className="mb-2 text-[13px] font-medium text-ink">Rows not imported</p>
              <ul className="max-h-64 space-y-2 overflow-y-auto">
                {result.failed.map((failure) => (
                  <li
                    key={failure.row}
                    className="rounded-xl border border-hairline px-3.5 py-2.5"
                  >
                    <p className="text-[13px] font-medium text-ink">Row {failure.row}</p>
                    <p className="mt-0.5 text-[12px] text-ink-2">{failure.error}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[13px] text-success">
              Every row imported cleanly. The class list and section counts are refreshed.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
