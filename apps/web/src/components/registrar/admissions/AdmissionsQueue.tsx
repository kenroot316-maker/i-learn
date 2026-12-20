'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  IconButton,
  Input,
  Menu,
  Select,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { LEVEL_TYPES, dayLabel, levelLabel, useDebounced } from '@/components/registrar/types';
import {
  DecisionDialog,
  type DecisionPayload,
  type RequirementOption,
  type SectionOption,
} from './DecisionDialog';
import { WindowBanner } from './WindowBanner';
import {
  APPLICANT_TYPE_OPTIONS,
  STATUS_FILTER_GROUPS,
  applicantTypeLabel,
  applicationLine,
  currentWindow,
  docsLabel,
  docsTone,
  fullNameOf,
  isDecided,
  requestableDocuments,
  statusLabel,
  statusTone,
  toDecisionResult,
  toDetail,
  toListPayload,
  toWindows,
  type AdmissionWindow,
  type ApplicationRow,
  type DecisionAction,
} from './types';

const PAGE_SIZE = 25;

interface Notice {
  text: string;
  href?: string;
  hrefLabel?: string;
}

/**
 * /registrar/admissions — the intake queue.
 *
 * The filter set is exactly `ListApplicationsDto`, one control per query param,
 * because the API validates that DTO with `whitelist: true`: anything not
 * declared there is stripped, and a value outside it is a 400. That is why
 * `status` is a single Select (see `STATUS_FILTER_GROUPS`) rather than the
 * multi-status tab bar an earlier draft assumed — `status` is `@IsIn`-checked
 * against one value at a time.
 */
export function AdmissionsQueue() {
  const router = useRouter();

  const [windows, setWindows] = useState<AdmissionWindow[]>([]);
  const [rows, setRows] = useState<ApplicationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [level, setLevel] = useState('');
  const [applicantType, setApplicantType] = useState('');
  const [docsOutstanding, setDocsOutstanding] = useState(false);
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const debounced = useDebounced(query);

  /* The open dialog. `requirements` is fetched lazily for REQUEST_DOCS so the
     registrar ticks the real outstanding items rather than a blank list. */
  const [dialogFor, setDialogFor] = useState<ApplicationRow | null>(null);
  const [dialogAction, setDialogAction] = useState<DecisionAction | null>(null);
  const [dialogRequirements, setDialogRequirements] = useState<RequirementOption[]>([]);
  // Wave 6 — this grade's sections for the accept-time placement picker.
  const [dialogSections, setDialogSections] = useState<SectionOption[]>([]);
  const [dialogSectionsLoading, setDialogSectionsLoading] = useState(false);
  const [preparing, setPreparing] = useState(false);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api<unknown>('/admissions/windows');
        if (!cancelled) setWindows(toWindows(data));
      } catch {
        // The banner is context, not the page. A window read that fails must not
        // take the queue with it — the queue is still usable and says so itself.
        if (!cancelled) setWindows([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const params = new URLSearchParams();
        if (status) params.set('status', status);
        if (level) params.set('levelType', level);
        if (applicantType) params.set('applicantType', applicantType);
        if (docsOutstanding) params.set('documents', 'pending');
        if (debounced.trim()) params.set('q', debounced.trim());
        params.set('take', String(PAGE_SIZE));
        params.set('skip', String(page * PAGE_SIZE));
        const data = await api<unknown>(`/admissions/applications?${params}`);
        if (!cancelled) {
          const payload = toListPayload(data);
          setRows(payload.items);
          setTotal(payload.total);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debounced, status, level, applicantType, docsOutstanding, page, reloadKey]);

  /* A filter change resets paging — page 3 of the old filter is meaningless. */
  useEffect(() => {
    setPage(0);
  }, [debounced, status, level, applicantType, docsOutstanding]);

  const filtered = Boolean(
    debounced.trim() || status || level || applicantType || docsOutstanding,
  );

  function clearFilters() {
    setQuery('');
    setStatus('');
    setLevel('');
    setApplicantType('');
    setDocsOutstanding(false);
  }

  /** Open a decision. REQUEST_DOCS needs the checklist, so it is fetched first. */
  async function openDecision(row: ApplicationRow, action: DecisionAction) {
    setDialogFor(row);
    setDialogAction(action);
    setDialogRequirements([]);
    // Wave 6 — ACCEPT offers this grade's sections for the placement picker.
    if (action === 'ACCEPT') {
      setDialogSections([]);
      setDialogSectionsLoading(true);
      try {
        const params = new URLSearchParams();
        params.set('levelType', row.levelType);
        if (row.gradeLevel) params.set('gradeLevel', row.gradeLevel);
        const rows = await api<Array<{ id: string; name: string; gradeLevel: string; enrolled: number; capacity: number }>>(
          `/academic/sections?${params.toString()}`,
        );
        setDialogSections(Array.isArray(rows) ? rows : []);
      } catch {
        // An empty picker is the honest fallback — "assign later" still stands.
        setDialogSections([]);
      } finally {
        setDialogSectionsLoading(false);
      }
      return;
    }
    if (action !== 'REQUEST_DOCS') return;

    setPreparing(true);
    try {
      const detail = toDetail(await api<unknown>(`/admissions/applications/${row.id}`));
      setDialogRequirements(
        requestableDocuments(detail.documents).map((doc) => ({ code: doc.code, label: doc.label })),
      );
    } catch {
      // Falling back to "no list" is honest: the dialog then asks for everything
      // still outstanding, which is what an empty tick-list means.
      setDialogRequirements([]);
    } finally {
      setPreparing(false);
    }
  }

  function closeDialog() {
    setDialogFor(null);
    setDialogAction(null);
    setDialogRequirements([]);
    setDialogSections([]);
  }

  async function submitDecision(payload: DecisionPayload) {
    if (!dialogFor || !dialogAction) return;
    const result = toDecisionResult(
      await api<unknown>(`/admissions/applications/${dialogFor.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ action: dialogAction, ...payload }),
      }),
    );

    closeDialog();

    if (dialogAction === 'ACCEPT') {
      const who = dialogFor;
      const placed = result.sectionName
        ? ` Placed in ${result.sectionName} — the seat is live in the enrollment console.`
        : ' Placement can be made in the enrollment console.';
      const assessed = result.assessmentId
        ? ' An enrollment-fee assessment was prepared for the business office.'
        : '';
      setNotice({
        text: result.provisionedStudentId
          ? `Accepted ${fullNameOf(who)}. A Student record was created${
              result.student?.name ? ` for ${result.student.name}` : ''
            }${result.student?.lrn ? ` (LRN ${result.student.lrn})` : ''}.${placed}${assessed}`
          : `Accepted ${fullNameOf(who)}. The application reads approved.`,
        href: result.provisionedStudentId ? `/registrar/students/${result.provisionedStudentId}` : undefined,
        hrefLabel: 'Open the student record',
      });
    } else {
      const verb =
        dialogAction === 'REJECT'
          ? 'Rejected'
          : dialogAction === 'WAITLIST'
            ? 'Waitlisted'
            : 'Requested documents from';
      setNotice({ text: `${verb} ${fullNameOf(dialogFor)}.` });
    }

    reload();
  }

  const win = currentWindow(windows);
  const shownFrom = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const shownTo = Math.min((page + 1) * PAGE_SIZE, total);
  const hasNext = (page + 1) * PAGE_SIZE < total;

  return (
    <>
      <PageHeader
        title="Admissions"
        sub={
          loading
            ? 'Loading the intake queue…'
            : `${total} application${total === 1 ? '' : 's'} match${total === 1 ? 'es' : ''} the filters`
        }
      />

      <WindowBanner win={win} onRefresh={reload} />

      {notice && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-ink">
          <span className="flex items-start gap-2.5">
            <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <span>{notice.text}</span>
          </span>
          <span className="flex items-center gap-2">
            {notice.href && (
              <Link href={notice.href}>
                <Button variant="secondary" size="sm">
                  {notice.hrefLabel ?? 'Open'}
                  <Icon name="arrowRight" className="h-3.5 w-3.5" />
                </Button>
              </Link>
            )}
            <IconButton icon="x" label="Dismiss" onClick={() => setNotice(null)} />
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name or application no."
            className="pl-9"
          />
        </div>
        <div className="w-[190px]">
          <Select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {STATUS_FILTER_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.statuses.map((value) => (
                  <option key={value} value={value}>
                    {statusLabel(value)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <div className="w-[190px]">
          <Select value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">All levels</option>
            {LEVEL_TYPES.map((value) => (
              <option key={value} value={value}>
                {levelLabel(value)}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-[190px]">
          <Select
            value={applicantType}
            onChange={(event) => setApplicantType(event.target.value)}
          >
            <option value="">All applicant types</option>
            {APPLICANT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="inline-flex items-center gap-2 rounded-apple border border-hairline px-3.5 py-2">
          <Toggle
            checked={docsOutstanding}
            onChange={setDocsOutstanding}
            label="Only applications with documents outstanding"
          />
          <span className="text-[13px] text-ink-2">Documents outstanding</span>
        </div>
        {filtered && (
          <Button variant="ghost" onClick={clearFilters}>
            <Icon name="x" className="h-4 w-4" />
            Clear
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon="inbox"
            title={filtered ? 'No applications match those filters' : 'Nothing in the queue yet'}
            body={
              filtered
                ? 'Try another name, status, level or applicant type.'
                : win && !win.accepting
                  ? 'No admission window is open, so no family can start an application. Open a window to begin intake.'
                  : 'Applications appear here the moment a family submits one with the campus code.'
            }
            action={
              filtered ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Applicant</TH>
                  <TH>Applying for</TH>
                  <TH>Type</TH>
                  <TH>Documents</TH>
                  <TH>Status</TH>
                  <TH>Submitted</TH>
                  <TH>
                    <span className="sr-only">Actions</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR
                    key={row.id}
                    onClick={() => router.push(`/registrar/admissions/${row.id}`)}
                  >
                    <TD>
                      <div className="flex items-center gap-3">
                        <Avatar name={fullNameOf(row)} size="sm" />
                        <div className="min-w-0">
                          <span className="font-medium text-ink">{fullNameOf(row)}</span>
                          <span className="mt-0.5 block text-[12px] text-ink-3 tabular-nums">
                            {row.applicationNo || '—'}
                          </span>
                        </div>
                      </div>
                    </TD>
                    <TD>
                      <span className="font-medium text-ink">{row.gradeLevel ?? '—'}</span>
                      <span className="mt-0.5 block text-[12px] text-ink-3">
                        {applicationLine(row)}
                      </span>
                    </TD>
                    <TD className="text-ink-2">{applicantTypeLabel(row.applicantType)}</TD>
                    <TD>
                      <Badge tone={docsTone(row.docsReceived, row.docsTotal)}>
                        {docsLabel(row.docsReceived, row.docsTotal)}
                      </Badge>
                    </TD>
                    <TD>
                      <Badge tone={statusTone(row.status)}>{statusLabel(row.status)}</Badge>
                    </TD>
                    <TD className="whitespace-nowrap text-ink-2">
                      {row.submittedAt ? dayLabel(row.submittedAt) : '—'}
                    </TD>
                    <TD align="right">
                      {/* A click here must not also open the row's detail page. */}
                      <div onClick={(event) => event.stopPropagation()}>
                        <Menu
                          items={[
                            {
                              label: 'Open application',
                              icon: 'chevronRight',
                              onSelect: () => router.push(`/registrar/admissions/${row.id}`),
                            },
                            ...(!isDecided(row.status)
                              ? [
                                  {
                                    label: 'Accept',
                                    icon: 'userCheck' as const,
                                    onSelect: () => void openDecision(row, 'ACCEPT'),
                                  },
                                  {
                                    label: 'Waitlist',
                                    icon: 'hourglass' as const,
                                    onSelect: () => void openDecision(row, 'WAITLIST'),
                                  },
                                  {
                                    label: 'Request documents',
                                    icon: 'send' as const,
                                    onSelect: () => void openDecision(row, 'REQUEST_DOCS'),
                                  },
                                  {
                                    label: 'Reject',
                                    icon: 'x' as const,
                                    danger: true,
                                    onSelect: () => void openDecision(row, 'REJECT'),
                                  },
                                ]
                              : []),
                          ]}
                        >
                          <IconButton icon="ellipsis" label={`Actions for ${fullNameOf(row)}`} />
                        </Menu>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>

          {total > PAGE_SIZE && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-ink-2">
                Showing {shownFrom}–{shownTo} of {total}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page === 0}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                >
                  <Icon name="chevronLeft" className="h-3.5 w-3.5" />
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasNext}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Next
                  <Icon name="chevronRight" className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <DecisionDialog
        open={Boolean(dialogAction && dialogFor)}
        action={dialogAction}
        name={dialogFor ? fullNameOf(dialogFor) : ''}
        context={dialogFor ? applicationLine(dialogFor) : undefined}
        requirements={dialogRequirements}
        loading={preparing}
        sections={dialogSections}
        sectionsLoading={dialogSectionsLoading}
        onClose={closeDialog}
        onConfirm={submitDecision}
      />
    </>
  );
}
