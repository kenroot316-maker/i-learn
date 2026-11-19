'use client';

import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Modal,
  Select,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
} from '@/components/ui';
import { api, apiText, downloadText } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  entityTone,
  isNetworkRole,
  metaChangeKind,
  metaDiff,
  metaHasDetail,
  metaSummary,
  type AuditRow,
} from '@/components/admin/shared';

/** /admin/audit — searchable governance audit feed with a per-entry drawer. */
export default function AuditLogPage() {
  const { campuses, user } = useSession();
  const canFilterCampus = isNetworkRole(user?.role);

  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const [query, setQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [campusFilter, setCampusFilter] = useState('');

  const [selected, setSelected] = useState<AuditRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await api<AuditRow[]>('/audit?limit=500');
        if (!cancelled) {
          setRows(data);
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
  }, [nonce]);

  const campusName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of campuses) map.set(c.id, c.name);
    return map;
  }, [campuses]);

  const entityOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.entity))).sort(),
    [rows],
  );
  const actionOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.action))).sort(),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (entityFilter && row.entity !== entityFilter) return false;
      if (actionFilter && row.action !== actionFilter) return false;
      if (campusFilter) {
        if (campusFilter === 'network' ? row.campusId !== null : row.campusId !== campusFilter)
          return false;
      }
      if (q) {
        const haystack = `${row.actorName} ${row.action} ${row.entity} ${row.entityId ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [rows, query, entityFilter, actionFilter, campusFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visibleRows = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [query, entityFilter, actionFilter, campusFilter, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const hasFilters = !!query.trim() || !!entityFilter || !!actionFilter || !!campusFilter;

  function clearFilters() {
    setQuery('');
    setEntityFilter('');
    setActionFilter('');
    setCampusFilter('');
  }

  /** C5 — the same feed, same filters, as a CSV the office can file. */
  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (entityFilter) params.set('entity', entityFilter);
      if (actionFilter) params.set('action', actionFilter);
      if (campusFilter && campusFilter !== 'network') params.set('campusId', campusFilter);
      const qs = params.toString();
      const csv = await apiText(`/audit/export${qs ? `?${qs}` : ''}`);
      downloadText(`audit-export-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Audit Log"
        sub={`${filtered.length} of ${rows.length} recorded ${rows.length === 1 ? 'entry' : 'entries'}`}
        actions={
          <Button variant="secondary" size="sm" loading={exporting} onClick={exportCsv}>
            <Icon name="download" className="h-4 w-4" />
            Export CSV
          </Button>
        }
      />

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <Button variant="secondary" size="sm" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" className="h-4 w-4" />
            Retry
          </Button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actor, action, or entity"
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
            <option value="">All entities</option>
            {entityOptions.map((entity) => (
              <option key={entity} value={entity}>
                {entity}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-56">
          <Select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
            <option value="">All actions</option>
            {actionOptions.map((action) => (
              <option key={action} value={action}>
                {action}
              </option>
            ))}
          </Select>
        </div>
        {canFilterCampus && campuses.length > 1 && (
          <div className="w-48">
            <Select value={campusFilter} onChange={(e) => setCampusFilter(e.target.value)}>
              <option value="">All campuses</option>
              <option value="network">Network-wide</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : error && rows.length === 0 ? null : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon="shield"
            title={hasFilters ? 'No matching entries' : 'No audit entries yet'}
            body={
              hasFilters
                ? 'Try a different search or clear the filters.'
                : 'Mutations across the network are recorded here as they happen.'
            }
            action={
              hasFilters ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>When</TH>
                <TH>Actor</TH>
                <TH>Action</TH>
                <TH>Entity</TH>
                <TH>Campus</TH>
                <TH>Details</TH>
              </TR>
            </THead>
            <TBody>
              {visibleRows.map((row) => (
                <TR
                  key={row.id}
                  // The row is the affordance: every recorded entry can be
                  // opened. Rows without meta open a thinner drawer (the
                  // who/what/when still deserve a place to be read whole).
                  onClick={() => setSelected(row)}
                >
                  <TD className="whitespace-nowrap text-ink-2">{formatDateTime(row.createdAt)}</TD>
                  <TD className="whitespace-nowrap">{row.actorName}</TD>
                  <TD className="whitespace-nowrap font-medium text-ink">{row.action}</TD>
                  <TD>
                    <Badge tone={entityTone(row.entity)}>{row.entity}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap text-ink-2">
                    {row.campusId ? (campusName.get(row.campusId) ?? 'Campus') : 'Network'}
                  </TD>
                  <TD className="max-w-[280px]">
                    {metaHasDetail(row.meta) ? (
                      <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
                        <span className="truncate">{metaSummary(row.meta)}</span>
                        <Icon
                          name="chevronRight"
                          className="h-3.5 w-3.5 shrink-0 text-ink-3"
                        />
                      </span>
                    ) : (
                      <span className="text-[12px] text-ink-3">—</span>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-ink-3" aria-live="polite">
          {filtered.length === 0
            ? 'No entries to display'
            : `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} of ${filtered.length} entries`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-28">
            <Select
              aria-label="Rows per page"
              value={String(pageSize)}
              onChange={(event) => setPageSize(Number(event.target.value))}
            >
              <option value="10">10 rows</option>
              <option value="25">25 rows</option>
              <option value="50">50 rows</option>
              <option value="100">100 rows</option>
            </Select>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Previous
          </Button>
          <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">
            Page {page} of {pageCount}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
          >
            Next
          </Button>
        </div>
      </div>

      <AuditDetailDrawer row={selected} campusName={selected?.campusId ? campusName.get(selected.campusId) : undefined} onClose={() => setSelected(null)} />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* The detail drawer                                                          */
/* -------------------------------------------------------------------------- */

function AuditDetailDrawer({
  row,
  campusName,
  onClose,
}: {
  row: AuditRow | null;
  campusName: string | undefined;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [row]);

  if (!row) return null;

  const diff = metaDiff(row.meta);
  const change = metaChangeKind(row.meta);
  const prettyMeta = row.meta ? JSON.stringify(row.meta, null, 2) : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(prettyMeta ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // A clipboard refusal (permissions, http context) is not worth an error
      // surface — the JSON is on screen to select by hand regardless.
    }
  }

  return (
    <Modal
      open={!!row}
      onClose={onClose}
      title={row.action}
      sub={`${formatDateTime(row.createdAt)} · ${row.actorName}${campusName ? ` · ${campusName}` : ' · Network'}`}
      width="max-w-3xl"
      footer={
        <>
          {prettyMeta && (
            <Button variant="secondary" size="sm" onClick={copy}>
              <Icon name={copied ? 'check' : 'paperclip'} className="h-4 w-4" />
              {copied ? 'Copied' : 'Copy JSON'}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-3">
        <Field label="Actor" value={row.actorName} />
        <Field label="Action" value={row.action} mono />
        <Field label="Entity" value={row.entity} mono />
        <Field label="Entity ID" value={row.entityId ?? '—'} mono />
        <Field label="Campus" value={campusName ?? (row.campusId ? row.campusId : 'Network-wide')} />
        <Field label="Recorded" value={formatDateTime(row.createdAt)} />
      </dl>

      {row.meta && (
        <div className="mt-6">
          {diff ? (
            <>
              <div className="mb-2.5 flex items-center gap-2">
                <Badge tone={change === 'created' ? 'green' : change === 'removed' ? 'red' : 'blue'}>
                  {change}
                </Badge>
                <p className="text-[12px] text-ink-3">
                  What the write found, and what it left behind.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <DiffPane
                  tone={change === 'created' ? 'empty' : 'before'}
                  label="Before"
                  value={diff.before}
                />
                <DiffPane
                  tone={change === 'removed' ? 'empty' : 'after'}
                  label="After"
                  value={diff.after}
                />
              </div>
              <OtherMetaKeys meta={row.meta} />
            </>
          ) : (
            <>
              <p className="mb-2 text-[12px] font-medium text-ink-3">Recorded context</p>
              <pre className="max-h-80 overflow-y-auto rounded-xl border border-hairline bg-surface/60 p-4 font-mono text-[12px] leading-relaxed text-ink">
                {prettyMeta}
              </pre>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function DiffPane({
  label,
  value,
  tone,
}: {
  label: string;
  value: Record<string, unknown> | null;
  tone: 'before' | 'after' | 'empty';
}) {
  return (
    <div>
      <p
        className={`mb-2 text-[12px] font-medium ${
          tone === 'after' ? 'text-success' : tone === 'before' ? 'text-danger' : 'text-ink-3'
        }`}
      >
        {label}
      </p>
      {value ? (
        <pre className="max-h-72 overflow-y-auto rounded-xl border border-hairline bg-surface/60 p-4 font-mono text-[12px] leading-relaxed text-ink">
          {JSON.stringify(value, null, 2)}
        </pre>
      ) : (
        <div className="rounded-xl border border-dashed border-hairline p-4 text-[12.5px] text-ink-3">
          Nothing recorded on this side.
        </div>
      )}
    </div>
  );
}

/** Context keys that are not the before/after pair ride under the diff. */
function OtherMetaKeys({ meta }: { meta: Record<string, unknown> }) {
  const others = Object.entries(meta).filter(
    ([k, v]) => k !== 'before' && k !== 'after' && v !== null && v !== undefined,
  );
  if (others.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="mb-2 text-[12px] font-medium text-ink-3">Context</p>
      <dl className="space-y-1.5 rounded-xl border border-hairline px-4 py-3 text-[12.5px]">
        {others.map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-4">
            <dt className="text-ink-2">{k}</dt>
            <dd className="max-w-[60%] break-words text-right font-mono text-[12px] text-ink">
              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11.5px] font-medium uppercase tracking-wide text-ink-3">{label}</dt>
      <dd
        className={`mt-0.5 break-words text-ink ${mono ? 'font-mono text-[12px]' : ''}`}
        title={value}
      >
        {value || '—'}
      </dd>
    </div>
  );
}
