'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { PageHeader } from '@/components/portal/shell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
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
import { api } from '@/lib/api';
import { RetryButton } from '@/components/portal/retry';
import {
  ENROLLMENT_STATUSES,
  LEVEL_SHORT,
  LEVEL_TYPES,
  enrollmentLabel,
  enrollmentTone,
  levelLabel,
  useDebounced,
  type DirectoryRow,
} from '@/components/registrar/types';

/** /registrar/students — the learner directory across every level. */
export function StudentDirectory() {
  const router = useRouter();
  const [rows, setRows] = useState<DirectoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<'name' | 'grade' | 'status'>('name');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [reloadKey, setReloadKey] = useState(0);
  const debounced = useDebounced(query);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRows([]);
    setError(null);
    (async () => {
      try {
        const params = new URLSearchParams();
        if (debounced.trim()) params.set('q', debounced.trim());
        if (level) params.set('levelType', level);
        if (status) params.set('status', status);
        const data = await api<DirectoryRow[]>(
          `/enrollment/students${params.toString() ? `?${params}` : ''}`,
        );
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
  }, [debounced, level, status, reloadKey]);

  const filtered = Boolean(debounced.trim() || level || status);
  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      if (sort === 'grade') {
        const grade = (a.gradeLevel ?? '').localeCompare(b.gradeLevel ?? '', undefined, { numeric: true });
        return grade || a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
      }
      if (sort === 'status') {
        const state = (a.enrollmentStatus ?? '').localeCompare(b.enrollmentStatus ?? '');
        return state || a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
      }
      return a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName);
    });
  }, [rows, sort]);
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const visibleRows = useMemo(
    () => sortedRows.slice((page - 1) * pageSize, page * pageSize),
    [sortedRows, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [debounced, level, status, sort, pageSize]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  return (
    <>
      <PageHeader
        title="Students"
        sub={loading ? 'Loading the learner register…' : `${rows.length} learners on this campus`}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name or LRN"
            className="pl-9"
          />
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
          <Select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {ENROLLMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {enrollmentLabel(value)}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-[170px]">
          <Select aria-label="Sort learners" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="name">Sort: Name</option>
            <option value="grade">Sort: Grade</option>
            <option value="status">Sort: Status</option>
          </Select>
        </div>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setQuery('');
              setLevel('');
              setStatus('');
            }}
          >
            <Icon name="x" className="h-4 w-4" />
            Clear
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <ErrorNote>{error}</ErrorNote>
          <RetryButton onClick={() => setReloadKey((value) => value + 1)} loading={loading} />
        </div>
      )}

      {loading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : error ? null : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon="users"
            title={filtered ? 'No learners match those filters' : 'No learners on the register yet'}
            body={
              filtered
                ? 'Try another name, LRN, level or status.'
                : 'Learners appear here once they are admitted and enrolled in a section.'
            }
            action={
              filtered ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setLevel('');
                    setStatus('');
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Link href="/registrar/enrollment">
                  <Button>
                    <Icon name="clipboardCheck" className="h-4 w-4" />
                    Go to enrollment
                  </Button>
                </Link>
              )
            }
          />
        </Card>
      ) : (
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Learner</TH>
                <TH>LRN</TH>
                <TH>Level</TH>
                <TH>Section</TH>
                <TH>Status</TH>
                <TH>
                  <span className="sr-only">Open</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {visibleRows.map((row) => (
                <TR key={row.id} onClick={() => router.push(`/registrar/students/${row.id}`)}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <Avatar name={`${row.firstName} ${row.lastName}`} size="sm" />
                      <div className="min-w-0">
                        <span className="font-medium text-ink">
                          {row.lastName}, {row.firstName}
                          {row.middleName ? ` ${row.middleName.charAt(0)}.` : ''}
                        </span>
                        {row.program && (
                          <span className="mt-0.5 block text-[12px] text-ink-3">{row.program}</span>
                        )}
                      </div>
                    </div>
                  </TD>
                  <TD className="tabular-nums text-ink-2">{row.lrn ?? '—'}</TD>
                  <TD>
                    {row.levelType ? (
                      <span>
                        <span className="font-medium text-ink">{row.gradeLevel}</span>
                        <span className="mt-0.5 block text-[12px] text-ink-3">
                          {LEVEL_SHORT[row.levelType] ?? row.levelType}
                        </span>
                      </span>
                    ) : (
                      <span className="text-ink-3">Not enrolled</span>
                    )}
                  </TD>
                  <TD className="text-ink-2">{row.sectionName ?? '—'}</TD>
                  <TD>
                    <Badge tone={enrollmentTone(row.enrollmentStatus)}>
                      {enrollmentLabel(row.enrollmentStatus)}
                    </Badge>
                  </TD>
                  <TD align="right">
                    <Icon name="chevronRight" className="ml-auto h-4 w-4 text-ink-3" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      )}
      {!loading && rows.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-ink-3" aria-live="polite">
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, sortedRows.length)} of {sortedRows.length} learners
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-28">
              <Select aria-label="Learners per page" value={String(pageSize)} onChange={(event) => setPageSize(Number(event.target.value))}>
                <option value="10">10 rows</option>
                <option value="25">25 rows</option>
                <option value="50">50 rows</option>
                <option value="100">100 rows</option>
              </Select>
            </div>
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
            <span className="min-w-20 text-center text-[12px] tabular-nums text-ink-2">Page {page} of {pageCount}</span>
            <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</Button>
          </div>
        </div>
      )}
    </>
  );
}
