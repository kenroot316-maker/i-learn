'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Select,
  Skeleton,
  StatCard,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Tabs,
  Textarea,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useApi } from '@/components/student/use-api';
import { RetryButton } from '@/components/portal/retry';
import { useRequireRole, useSession } from '@/lib/session';
import { formatDateTime } from '@/lib/format';
import {
  OUTREACH_CATEGORIES,
  OUTREACH_CATEGORY_LABELS,
  OUTREACH_SENDER_ROLES,
  OUTREACH_TEMPLATE_WRITE_ROLES,
  batchStatusTone,
  outboundStatusTone,
  outreachCategoryTone,
  smsSegments,
  type AudiencePreview,
  type BatchAudience,
  type BatchDetailPayload,
  type BatchListPayload,
  type BatchSendResult,
  type NotificationTemplate,
  type OutreachCategory,
  type OutreachProviders,
} from '@/components/notifications/outreach';

/**
 * Outreach console (Track A, item #11 H2) — authored parent communication:
 *
 *   COMPOSE    category → template → channels → audience → body → confirm →
 *              send (with the consent-filtered reach preview)
 *   LOG        every batch with its delivery counts; detail drawer with the
 *              masked recipient ledger + flush
 *   TEMPLATES  the campus {{placeholder}} bodies per key per channel
 *
 * The honest-provider rule runs the page: GET /notifications/providers says
 * which adapter is live per channel, and console mode (the default) is stated
 * plainly — messages logged, not delivered. A live adapter (Semaphore/Brevo)
 * activates by env key only; nothing on this page changes.
 */

interface SectionRow {
  id: string;
  name: string;
  gradeLevel: string;
  levelType: string;
  program: string | null;
}

interface DirectoryRow {
  id: string;
  lrn: string | null;
  firstName: string;
  lastName: string;
  sectionName: string | null;
  gradeLevel: string | null;
}

type AudienceScope = 'WHOLE_CAMPUS' | 'GRADE' | 'SECTION' | 'STUDENTS';

const TABS = [
  { value: 'compose', label: 'Compose' },
  { value: 'log', label: 'Log' },
  { value: 'templates', label: 'Templates' },
] as const;

type TabValue = (typeof TABS)[number]['value'];

export default function RegistrarOutreachPage() {
  const { ready } = useRequireRole(OUTREACH_SENDER_ROLES);
  const [tab, setTab] = useState<TabValue>('compose');
  if (!ready) return null;
  return (
    <div>
      <PageHeader
        title="Outreach"
        sub="SMS, email and in-app messages to parents — consent-filtered, delivery-logged"
      />
      <Tabs tabs={TABS} value={tab} onChange={setTab} className="mb-5" />
      {tab === 'compose' && <ComposeTab onSent={() => setTab('log')} />}
      {tab === 'log' && <LogTab />}
      {tab === 'templates' && <TemplatesTab />}
    </div>
  );
}

/* ------------------------------- providers --------------------------------- */

function ProvidersBanner() {
  const [providers, setProviders] = useState<OutreachProviders | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await api<OutreachProviders>('/notifications/providers');
        if (!cancelled) setProviders(payload);
      } catch {
        /* caption only — the send result reports the providers authoritatively */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!providers) return null;
  const consoleMode = providers.sms === 'console' && providers.email === 'console';
  return (
    <Card className="mb-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-[13px]">
        <span className="flex items-center gap-2">
          <span className="text-ink-2">SMS adapter:</span>
          <Badge tone={providers.sms === 'console' ? 'amber' : 'green'}>{providers.sms}</Badge>
        </span>
        <span className="flex items-center gap-2">
          <span className="text-ink-2">Email adapter:</span>
          <Badge tone={providers.email === 'console' ? 'amber' : 'green'}>{providers.email}</Badge>
        </span>
        {consoleMode && (
          <span className="text-warning">
            Console mode — messages are logged and shown in the Log, not delivered to phones or
            inboxes. A live provider activates by adding its API key in the deployment settings.
          </span>
        )}
      </div>
    </Card>
  );
}

/* -------------------------------- compose ---------------------------------- */

function ComposeTab({ onSent }: { onSent: () => void }) {
  const { user } = useSession();
  const sections = useApi<SectionRow[]>('/academic/sections');
  const templates = useApi<NotificationTemplate[]>('/notifications/templates');

  const [category, setCategory] = useState<OutreachCategory>('OPERATIONAL');
  const [templateId, setTemplateId] = useState('');
  const [channels, setChannels] = useState({ sms: true, email: false });
  const [scope, setScope] = useState<AudienceScope>('WHOLE_CAMPUS');
  const [gradeLevel, setGradeLevel] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');

  const [selected, setSelected] = useState<DirectoryRow[]>([]);
  const [studentQuery, setStudentQuery] = useState('');
  const [studentResults, setStudentResults] = useState<DirectoryRow[] | null>(null);
  const [studentLoading, setStudentLoading] = useState(false);

  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [lastSend, setLastSend] = useState<BatchSendResult | null>(null);

  /* ------------------------- students scope (search) ------------------------ */

  useEffect(() => {
    if (scope !== 'STUDENTS' || !studentQuery.trim()) {
      setStudentResults(null);
      setStudentLoading(false);
      return;
    }
    const timer = window.setTimeout(() => {
      let cancelled = false;
      setStudentLoading(true);
      (async () => {
        try {
          // Same directory read the learners console uses; ENROLLED only —
          // outreach goes to current families, never to dropped/transferred records.
          const rows = await api<DirectoryRow[]>(
            `/enrollment/students?q=${encodeURIComponent(studentQuery.trim())}&status=ENROLLED`,
          );
          if (!cancelled) setStudentResults(rows);
        } catch {
          if (!cancelled) setStudentResults([]);
        } finally {
          if (!cancelled) setStudentLoading(false);
        }
      })();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [scope, studentQuery]);

  function toggleStudent(row: DirectoryRow) {
    setSelected((current) =>
      current.some((s) => s.id === row.id) ? current.filter((s) => s.id !== row.id) : [...current, row],
    );
  }

  /* -------------------------------- audience -------------------------------- */

  const gradeOptions = useMemo(() => {
    const list = sections.data ?? [];
    return [...new Set(list.map((s) => s.gradeLevel))].sort((a, b) => a.localeCompare(b));
  }, [sections.data]);

  const gradeSections = useMemo(() => {
    const list = sections.data ?? [];
    return gradeLevel ? list.filter((s) => s.gradeLevel === gradeLevel) : list;
  }, [sections.data, gradeLevel]);

  const audience: BatchAudience | null = useMemo(() => {
    switch (scope) {
      case 'GRADE':
        return gradeLevel ? { gradeLevel } : null;
      case 'SECTION':
        return sectionId ? { sectionId } : null;
      case 'STUDENTS':
        return selected.length > 0 ? { studentIds: selected.map((s) => s.id) } : null;
      case 'WHOLE_CAMPUS':
      default:
        return {};
    }
  }, [scope, gradeLevel, sectionId, selected]);

  const audienceKey = useMemo(() => JSON.stringify(audience ?? null), [audience]);

  // The reach preview re-resolves the audience on every filter change — the
  // numbers the confirm dialog shows are the same resolution the send runs,
  // so they can never disagree. A preview failure never blocks composing.
  useEffect(() => {
    if (audienceKey === 'null') {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    (async () => {
      try {
        const payload = await api<AudiencePreview>(
          `/notifications/audience-preview?${audienceKeyToQuery(audience)}`,
        );
        if (!cancelled) setPreview(payload);
      } catch (e) {
        if (!cancelled) {
          setPreview(null);
          setPreviewError((e as Error).message);
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // audienceKey (the serialized audience) is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audienceKey]);

  /* ---------------------------------- body ---------------------------------- */

  const categoryTemplates = useMemo(
    () => (templates.data ?? []).filter((t) => t.category === category && t.active),
    [templates.data, category],
  );

  function insertChip(chip: string) {
    setBody((current) => (current && !current.endsWith(' ') ? `${current} ${chip}` : current + chip));
  }

  /* ---------------------------------- send ---------------------------------- */

  function requestSend() {
    const next: Record<string, string> = {};
    // No SMS/email is legitimate: the in-app copy alone reaches every
    // guardian with a portal login (the compose screen shows it as the
    // always-on channel), so the API contract allows channels: [].
    if (!audience) {
      next.audience =
        scope === 'GRADE'
          ? 'Choose a grade level for the audience.'
          : scope === 'SECTION'
            ? 'Choose a section for the audience.'
            : 'Search and select at least one student.';
    }
    if (channels.email && !subject.trim()) next.subject = 'Email needs a subject line.';
    if (!body.trim()) next.body = 'Write the message body.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setConfirmOpen(true);
  }

  async function send() {
    if (!audience) return;
    const payloadChannels: string[] = [];
    if (channels.sms) payloadChannels.push('SMS');
    if (channels.email) payloadChannels.push('EMAIL');
    setSending(true);
    setSendError(null);
    try {
      const result = await api<BatchSendResult>('/notifications/batches', {
        method: 'POST',
        body: JSON.stringify({
          category,
          channels: payloadChannels,
          ...(templateId
            ? { templateKey: (templates.data ?? []).find((t) => t.id === templateId)?.key }
            : {}),
          ...(channels.email ? { subject: subject.trim() } : {}),
          body: body.trim(),
          audience,
        }),
      });
      setLastSend(result);
      setConfirmOpen(false);
    } catch (e) {
      setConfirmOpen(false);
      setSendError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const segments = smsSegments(body.length);

  return (
    <div className="grid gap-5">
      <ProvidersBanner />

      {lastSend && (
        <Card>
          <CardHeader
            title="Send result"
            sub={`via ${lastSend.smsProvider} (SMS) / ${lastSend.emailProvider} (email)`}
            action={
              <Button variant="ghost" size="sm" onClick={() => setLastSend(null)}>
                Dismiss
              </Button>
            }
          />
          <div className="grid grid-cols-2 gap-4 px-5 pb-5 sm:grid-cols-4">
            <StatCard label="Recipients" value={lastSend.total} />
            <StatCard label="Delivered" value={lastSend.sent} />
            <StatCard label="Failed" value={lastSend.failed} />
            <StatCard label="Status" value={lastSend.status} />
          </div>
          <div className="px-5 pb-5">
            <Button variant="secondary" size="sm" onClick={onSent}>
              Open the delivery Log
            </Button>
          </div>
        </Card>
      )}
      {sendError && (
        <div className="mb-1">
          <ErrorNote>{sendError}</ErrorNote>
        </div>
      )}

      <Card>
        <CardHeader
          title="Compose"
          sub={`Signed in as ${user?.role ?? 'staff'} — EMERGENCY needs Campus Admin, the finance desk sends Operational only`}
        />
        <div className="grid gap-4 px-5 pb-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" required>
              <Select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value as OutreachCategory);
                  setTemplateId('');
                }}
                aria-label="Batch category"
              >
                {OUTREACH_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {OUTREACH_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Template (optional)"
              hint="Custom text wins when both are filled; a template fills only the channels it has a body for."
            >
              <Select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                aria-label="Template"
              >
                <option value="">Custom message</option>
                {categoryTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.channel})
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <span className="flex items-center gap-2">
              <Toggle
                checked={channels.sms}
                onChange={(next) => setChannels((c) => ({ ...c, sms: next }))}
                label="Send as SMS"
              />
              <span className="text-[13px] text-ink-2">SMS</span>
            </span>
            <span className="flex items-center gap-2">
              <Toggle
                checked={channels.email}
                onChange={(next) => setChannels((c) => ({ ...c, email: next }))}
                label="Send as email"
              />
              <span className="text-[13px] text-ink-2">Email</span>
            </span>
            <span className="text-[12px] text-ink-3">
              In-app is always on — every guardian with a portal login gets the message in their
              notifications.
            </span>
          </div>

          <Field label="Audience" error={errors.audience} required>
            <Select
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as AudienceScope);
                setGradeLevel('');
                setSectionId('');
              }}
              aria-label="Audience scope"
            >
              <option value="WHOLE_CAMPUS">Whole campus — all sections, every level</option>
              <option value="GRADE">One grade level</option>
              <option value="SECTION">One section</option>
              <option value="STUDENTS">Selected students</option>
            </Select>
          </Field>

          {scope === 'GRADE' && (
            <Field label="Grade level" required>
              <Select
                value={gradeLevel}
                onChange={(e) => setGradeLevel(e.target.value)}
                aria-label="Grade level"
              >
                <option value="">Choose a grade…</option>
                {gradeOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {scope === 'SECTION' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Grade level">
                <Select
                  value={gradeLevel}
                  onChange={(e) => {
                    setGradeLevel(e.target.value);
                    setSectionId('');
                  }}
                  aria-label="Filter sections by grade"
                >
                  <option value="">All grades</option>
                  {gradeOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Section" required>
                <Select
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  aria-label="Section"
                >
                  <option value="">Choose a section…</option>
                  {gradeSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.gradeLevel}
                      {s.program ? ` · ${s.program}` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          {scope === 'STUDENTS' && (
            <div className="grid gap-3">
              <Field label="Search students" hint="Current (ENROLLED) learners only — type a name or LRN.">
                <Input
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="e.g. Ana Santos or 1360…"
                  aria-label="Student search"
                />
              </Field>
              {studentLoading && <Skeleton className="h-16 rounded-xl" />}
              {studentResults && studentResults.length === 0 && !studentLoading && (
                <p className="text-[13px] text-ink-3">No enrolled learner matches that search.</p>
              )}
              {studentResults && studentResults.length > 0 && (
                <ul className="max-h-56 overflow-y-auto rounded-xl border border-hairline">
                  {studentResults.slice(0, 50).map((row) => {
                    const picked = selected.some((s) => s.id === row.id);
                    return (
                      <li key={row.id}>
                        <button
                          type="button"
                          onClick={() => toggleStudent(row)}
                          className={`flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left text-[13px] transition-colors hover:bg-surface ${picked ? 'text-ink' : 'text-ink-2'}`}
                        >
                          <span>
                            {row.lastName}, {row.firstName}
                            {row.sectionName ? ` · ${row.sectionName}` : ''}
                          </span>
                          <Badge tone={picked ? 'green' : 'gray'}>{picked ? 'Selected' : 'Add'}</Badge>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {selected.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {selected.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => toggleStudent(row)}
                      className="rounded-full border border-hairline px-3 py-1 text-[12px] text-ink-2 hover:bg-surface"
                    >
                      {row.firstName} {row.lastName} ✕
                    </button>
                  ))}
                  <span className="text-[12px] text-ink-3">{selected.length} selected</span>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              label="Students"
              value={previewLoading ? '…' : (preview?.students ?? '—')}
              hint={scope === 'WHOLE_CAMPUS' ? 'every enrolled learner on campus' : undefined}
            />
            <StatCard label="Guardians" value={previewLoading ? '…' : (preview?.guardians ?? '—')} />
            <StatCard
              label="SMS-capable / email-capable"
              value={previewLoading ? '…' : `${preview?.smsCapable ?? '—'} / ${preview?.emailCapable ?? '—'}`}
              hint="contact on file AND consent still granted"
            />
          </div>
          {previewError && <ErrorNote>{previewError}</ErrorNote>}

          {channels.email && (
            <Field label="Subject (email)" error={errors.subject} required>
              <Input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Fee reminder"
              />
            </Field>
          )}

          <Field
            label="Message body"
            error={errors.body}
            required
            hint="Placeholders like {{student}} fill per recipient when the batch sends — a missing one renders empty, never raw."
          >
            <Textarea
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-label="Message body"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-3">Insert:</span>
            {['{{student}}', '{{section}}', '{{campus}}', '{{date}}'].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => insertChip(chip)}
                className="rounded-full border border-hairline px-2.5 py-1 font-mono text-[12px] text-ink-2 hover:bg-surface"
              >
                {chip}
              </button>
            ))}
            <span className="ml-auto text-[12px] tabular-nums text-ink-3">
              {body.length} characters
              {channels.sms
                ? ` · ${segments || 1} SMS segment${(segments || 1) === 1 ? '' : 's'}`
                : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button onClick={requestSend}>Review send</Button>
          </div>
        </div>
      </Card>

      <Modal
        open={confirmOpen}
        onClose={() => {
          if (!sending) setConfirmOpen(false);
        }}
        title="Send this outreach?"
        sub="Consent flags are honored per channel — only guardians with the channel consent and a contact on file are queued."
        footer={
          <>
            <Button variant="secondary" disabled={sending} onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button loading={sending} onClick={send}>
              Send now
            </Button>
          </>
        }
      >
        <div className="grid gap-2 text-[14px] text-ink-2">
          <p>
            <span className="text-ink">Category:</span> {OUTREACH_CATEGORY_LABELS[category]}
          </p>
          <p>
            <span className="text-ink">Channels:</span>{' '}
            {[channels.sms ? 'SMS' : null, channels.email ? 'Email' : null, 'In-app']
              .filter(Boolean)
              .join(', ')}
          </p>
          <p>
            <span className="text-ink">Reach:</span>{' '}
            {preview
              ? `${preview.students} students · ${preview.guardians} guardians (${preview.smsCapable} SMS-capable, ${preview.emailCapable} email-capable)`
              : 'resolving…'}
          </p>
          <p className="text-[13px] text-ink-3">
            Every queued message also lands in the family&apos;s in-app notifications — the inbox is
            the record even when a provider fails.
          </p>
        </div>
      </Modal>
    </div>
  );
}

function audienceKeyToQuery(audience: BatchAudience | null): string {
  const params = new URLSearchParams();
  if (!audience) return params.toString();
  if (audience.gradeLevel) params.set('gradeLevel', audience.gradeLevel);
  if (audience.sectionId) params.set('sectionId', audience.sectionId);
  if (audience.studentIds?.length) params.set('studentIds', audience.studentIds.join(','));
  return params.toString();
}

/* ---------------------------------- log ------------------------------------ */

function LogTab() {
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [flushing, setFlushing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = useApi<BatchListPayload>(
    `/notifications/batches?${new URLSearchParams({
      ...(categoryFilter ? { category: categoryFilter } : {}),
      page: String(page),
    })}`,
  );

  // The detail drawer fetches on open; a flush re-runs both reads.
  const [detail, setDetail] = useState<BatchDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      setDetail(await api<BatchDetailPayload>(`/notifications/batches/${id}`));
    } catch (e) {
      setDetail(null);
      setDetailError((e as Error).message);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (detailId) void loadDetail(detailId);
    else setDetail(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailId]);

  async function flush() {
    if (!detail) return;
    setFlushing(true);
    setActionError(null);
    try {
      await api<BatchSendResult>(`/notifications/batches/${detail.id}/flush`, { method: 'POST' });
      if (detailId) await loadDetail(detailId);
      list.reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setFlushing(false);
    }
  }

  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 50));

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="max-w-[200px]"
          aria-label="Filter log by category"
        >
          <option value="">All categories</option>
          {OUTREACH_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {OUTREACH_CATEGORY_LABELS[c]}
            </option>
          ))}
          <option value="AUTOMATED">Automated (system)</option>
        </Select>
        {list.error && <RetryButton onClick={list.reload} loading={list.loading} />}
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}

      {list.loading && !list.data ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !list.error && (list.data?.items.length ?? 0) === 0 ? (
        <Card>
          <EmptyState
            icon="send"
            title="No outreach sent yet"
            body="Every composed batch lands here with its delivery counts and the masked recipient ledger."
          />
        </Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Category</TH>
                <TH>Channels</TH>
                <TH>Audience</TH>
                <TH align="right">Sent / failed / total</TH>
                <TH>Status</TH>
                <TH>By</TH>
                <TH>When</TH>
              </TR>
            </THead>
            <TBody>
              {(list.data?.items ?? []).map((row) => (
                <TR key={row.id} onClick={() => setDetailId(row.id)}>
                  <TD>
                    <Badge tone={outreachCategoryTone(row.category)}>
                      {OUTREACH_CATEGORY_LABELS[row.category] ?? row.category}
                    </Badge>
                  </TD>
                  <TD className="text-ink-2">
                    {(row.channels as string[]).length
                      ? (row.channels as string[]).join(', ')
                      : 'In-app only'}
                  </TD>
                  <TD className="max-w-[220px] truncate text-ink-2">{audienceSummary(row.audience)}</TD>
                  <TD align="right" className="tabular-nums">
                    {row.sent} / {row.failed} / {row.total}
                  </TD>
                  <TD>
                    <Badge tone={batchStatusTone(row.status)}>{row.status}</Badge>
                  </TD>
                  <TD className="text-ink-2">{row.createdByName}</TD>
                  <TD className="text-ink-3">{formatDateTime(row.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-[13px] text-ink-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="tabular-nums">
            Page {page} of {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <Modal
        open={detailId !== null}
        onClose={() => setDetailId(null)}
        title="Batch detail"
        sub={
          detail
            ? `${OUTREACH_CATEGORY_LABELS[detail.category] ?? detail.category} · ${formatDateTime(detail.createdAt)}`
            : undefined
        }
        width="max-w-3xl"
        footer={
          detail && detail.sent + detail.failed < detail.total ? (
            <Button loading={flushing} onClick={flush}>
              Resend queued ({detail.total - detail.sent - detail.failed})
            </Button>
          ) : undefined
        }
      >
        {detailLoading && !detail ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : detailError ? (
          <ErrorNote>{detailError}</ErrorNote>
        ) : detail ? (
          <div className="grid gap-4">
            {actionError && <ErrorNote>{actionError}</ErrorNote>}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="Total" value={detail.total} />
              <StatCard label="Delivered" value={detail.sent} />
              <StatCard label="Failed" value={detail.failed} />
              <StatCard label="Status" value={detail.status} />
            </div>
            <div className="rounded-xl border border-hairline px-4 py-3">
              <p className="text-[13px] text-ink-2">
                <span className="text-ink">Body:</span> {detail.body}
              </p>
              {detail.templateKey && (
                <p className="mt-1 text-[12px] text-ink-3">template: {detail.templateKey}</p>
              )}
            </div>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Channel</TH>
                    <TH>Recipient (masked)</TH>
                    <TH>Student</TH>
                    <TH>Status</TH>
                    <TH>Provider</TH>
                  </TR>
                </THead>
                <TBody>
                  {detail.messages.map((m) => (
                    <TR key={m.id}>
                      <TD>{m.channel}</TD>
                      <TD className="font-mono text-[12px] text-ink-2">{m.recipient}</TD>
                      <TD className="text-ink-2">{m.studentName ?? '—'}</TD>
                      <TD>
                        <Badge tone={outboundStatusTone(m.status)}>{m.status}</Badge>
                        {m.error ? <span className="ml-2 text-[12px] text-danger">{m.error}</span> : null}
                      </TD>
                      <TD className="text-ink-3">{m.provider ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
            <p className="text-[12px] text-ink-3">
              Recipients are masked on purpose — the Log says who was messaged, never a contact list
              to copy from.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function audienceSummary(audience: unknown): string {
  const a = (audience ?? {}) as BatchAudience;
  const parts: string[] = [];
  if (a.gradeLevel) parts.push(`Grade ${a.gradeLevel}`);
  if (a.sectionId) parts.push('One section');
  if (a.studentIds?.length)
    parts.push(`${a.studentIds.length} student${a.studentIds.length === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' + ') : 'Whole campus';
}

/* -------------------------------- templates -------------------------------- */

function TemplatesTab() {
  const { user } = useSession();
  const canWrite = OUTREACH_TEMPLATE_WRITE_ROLES.includes(user?.role ?? '');
  const templates = useApi<NotificationTemplate[]>('/notifications/templates');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<NotificationTemplate | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    key: '',
    name: '',
    category: 'OPERATIONAL' as OutreachCategory,
    channel: 'SMS' as 'SMS' | 'EMAIL',
    subject: '',
    body: '',
  });
  const [editDraft, setEditDraft] = useState({ subject: '', body: '' });

  const groups = useMemo(() => {
    const rows = templates.data ?? [];
    const byKey = new Map<string, NotificationTemplate[]>();
    for (const row of rows) {
      const list = byKey.get(row.key) ?? [];
      list.push(row);
      byKey.set(row.key, list);
    }
    return [...byKey.entries()];
  }, [templates.data]);

  async function toggleActive(row: NotificationTemplate, next: boolean) {
    setBusyId(row.id);
    setError(null);
    try {
      await api(`/notifications/templates/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: next }),
      });
      templates.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(row: NotificationTemplate) {
    setEditDraft({ subject: row.subject ?? '', body: row.body });
    setFormError(null);
    setEditing(row);
  }

  async function saveEdit() {
    if (!editing) return;
    if (!editDraft.body.trim()) {
      setFormError('Please write the template body.');
      return;
    }
    if (editing.channel === 'EMAIL' && !editDraft.subject.trim()) {
      setFormError('Email needs a subject line.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await api(`/notifications/templates/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(editing.channel === 'EMAIL' ? { subject: editDraft.subject.trim() } : {}),
          body: editDraft.body,
        }),
      });
      setEditing(null);
      templates.reload();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function create() {
    if (!draft.key.trim() || !draft.name.trim() || !draft.body.trim()) {
      setFormError('Key, name and body are all required.');
      return;
    }
    if (!/^[A-Z][A-Z0-9_]{1,59}$/.test(draft.key.trim())) {
      setFormError('Key must be UPPER_SNAKE (letters, digits, underscore), starting with a letter.');
      return;
    }
    if (draft.channel === 'EMAIL' && !draft.subject.trim()) {
      setFormError('Email needs a subject line.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await api('/notifications/templates', {
        method: 'POST',
        body: JSON.stringify({
          key: draft.key.trim(),
          name: draft.name.trim(),
          category: draft.category,
          channel: draft.channel,
          ...(draft.channel === 'EMAIL' ? { subject: draft.subject.trim() } : {}),
          body: draft.body,
        }),
      });
      setCreating(false);
      setDraft({ key: '', name: '', category: 'OPERATIONAL', channel: 'SMS', subject: '', body: '' });
      templates.reload();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-5">
      {!canWrite && (
        <Card>
          <p className="px-5 py-4 text-[13px] text-ink-2">
            Template edits need a Campus Admin — the server rejects writes from other roles.
            Composing still works with custom bodies.
          </p>
        </Card>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={templates.reload} loading={templates.loading} />
        </div>
      )}

      {templates.loading && !templates.data ? (
        <div className="grid gap-4">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      ) : !templates.error && groups.length === 0 ? (
        <Card>
          <EmptyState
            icon="docText"
            title="No templates yet"
            body="Templates hold the reusable {{placeholder}} bodies per key per channel — compose with a custom message in the meantime."
            action={
              canWrite ? (
                <Button
                  onClick={() => {
                    setFormError(null);
                    setCreating(true);
                  }}
                >
                  New template
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          {canWrite && (
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  setFormError(null);
                  setCreating(true);
                }}
              >
                New template
              </Button>
            </div>
          )}
          {groups.map(([key, rows]) => (
            <Card key={key}>
              <CardHeader
                title={rows[0]?.name ?? key}
                sub={`key: ${key}`}
                action={
                  <Badge tone={outreachCategoryTone(rows[0]?.category ?? '')}>
                    {OUTREACH_CATEGORY_LABELS[rows[0]?.category ?? 'OPERATIONAL']}
                  </Badge>
                }
              />
              <div className="grid gap-3 px-5 pb-5">
                {rows.map((row) => (
                  <div key={row.id} className="rounded-xl border border-hairline p-4">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                      <Badge tone="gray">{row.channel}</Badge>
                      <span className="text-[12px] text-ink-3">{row.active ? 'Active' : 'Off'}</span>
                      {row.segments !== null && (
                        <span className="text-[12px] tabular-nums text-ink-3">
                          {row.segments} segment{row.segments === 1 ? '' : 's'}
                        </span>
                      )}
                      <span className="ml-auto flex items-center gap-2">
                        {canWrite && (
                          <Button variant="ghost" size="sm" onClick={() => startEdit(row)}>
                            Edit
                          </Button>
                        )}
                        <Toggle
                          checked={row.active}
                          disabled={!canWrite || busyId === row.id}
                          label={`${row.channel} template active`}
                          onChange={(next) => void toggleActive(row, next)}
                        />
                      </span>
                    </div>
                    {row.channel === 'EMAIL' && row.subject && (
                      <p className="mt-2 text-[13px] font-medium text-ink">Subject: {row.subject}</p>
                    )}
                    <p className="mt-1.5 break-words whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">
                      {row.body}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </>
      )}

      {/* Edit modal */}
      <Modal
        open={editing !== null}
        onClose={() => {
          if (!saving) setEditing(null);
        }}
        title={editing ? `Edit ${editing.name}` : 'Edit template'}
        sub={editing ? `${editing.channel} template · key: ${editing.key}` : undefined}
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" disabled={saving} onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button loading={saving} onClick={saveEdit}>
              Save template
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          {editing?.channel === 'EMAIL' && (
            <Field label="Subject" required>
              <Input
                type="text"
                value={editDraft.subject}
                onChange={(event) => setEditDraft({ ...editDraft, subject: event.target.value })}
                aria-label="Template subject"
              />
            </Field>
          )}
          <Field
            label="Body"
            required
            hint="Placeholders like {{student}} and {{section}} fill per recipient when the batch sends."
          >
            <Textarea
              rows={6}
              value={editDraft.body}
              onChange={(event) => setEditDraft({ ...editDraft, body: event.target.value })}
              aria-label="Template body"
            />
          </Field>
          {editing && (
            <p className="text-[12px] tabular-nums text-ink-3">
              {editDraft.body.length} characters
              {editing.channel === 'SMS'
                ? ` · ${smsSegments(editDraft.body.length) || 1} SMS segment${(smsSegments(editDraft.body.length) || 1) === 1 ? '' : 's'}`
                : ''}
            </p>
          )}
          {formError && <ErrorNote>{formError}</ErrorNote>}
        </div>
      </Modal>

      {/* Create modal */}
      <Modal
        open={creating}
        onClose={() => {
          if (!saving) setCreating(false);
        }}
        title="New template"
        sub="One body per key per channel — compose lists it by category."
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" disabled={saving} onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button loading={saving} onClick={create}>
              Create template
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <Field label="Key" required hint="UPPER_SNAKE machine key, e.g. TUITION_REMINDER">
            <Input
              value={draft.key}
              onChange={(e) => setDraft({ ...draft, key: e.target.value.toUpperCase() })}
              placeholder="ABSENCE_ALERT"
              aria-label="Template key"
            />
          </Field>
          <Field label="Name" required>
            <Input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Absence alert (SMS)"
              aria-label="Template name"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" required>
              <Select
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value as OutreachCategory })}
                aria-label="Template category"
              >
                <option value="AUTOMATED">Automated (system triggers)</option>
                {OUTREACH_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {OUTREACH_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Channel" required>
              <Select
                value={draft.channel}
                onChange={(e) => setDraft({ ...draft, channel: e.target.value as 'SMS' | 'EMAIL' })}
                aria-label="Template channel"
              >
                <option value="SMS">SMS</option>
                <option value="EMAIL">Email</option>
              </Select>
            </Field>
          </div>
          {draft.channel === 'EMAIL' && (
            <Field label="Subject" required>
              <Input
                value={draft.subject}
                onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                aria-label="Template subject"
              />
            </Field>
          )}
          <Field label="Body" required>
            <Textarea
              rows={5}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              aria-label="Template body"
            />
          </Field>
          <p className="text-[12px] tabular-nums text-ink-3">
            {draft.body.length} characters
            {draft.channel === 'SMS'
              ? ` · ${smsSegments(draft.body.length) || 1} SMS segment${(smsSegments(draft.body.length) || 1) === 1 ? '' : 's'}`
              : ''}
          </p>
          {formError && <ErrorNote>{formError}</ErrorNote>}
        </div>
      </Modal>
    </div>
  );
}
