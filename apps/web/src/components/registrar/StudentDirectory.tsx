'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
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
import { useSession } from '@/lib/session';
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
  const { user } = useSession();
  const canOpenPrivateProfile = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR'].includes(user?.role ?? '');
  const [rows, setRows] = useState<DirectoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('');
  const [status, setStatus] = useState('');
  const debounced = useDebounced(query);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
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
  }, [debounced, level, status]);

  const filtered = Boolean(debounced.trim() || level || status);

  return (
    <>
      <PageHeader
        title="Students"
        sub={loading ? 'Loading the learner register…' : `${rows.length} learners on this campus`}
      />

      {!canOpenPrivateProfile && (
        <div className="mb-4 rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
          Read-only directory: learner summaries are visible here. Private guardian contacts and financial balances in the 360° profile are restricted to the registrar and campus administrators.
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
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-80 rounded-2xl" />
      ) : rows.length === 0 ? (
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
              {rows.map((row) => (
                <TR
                  key={row.id}
                  onClick={canOpenPrivateProfile ? () => router.push(`/registrar/students/${row.id}`) : undefined}
                >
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
    </>
  );
}
