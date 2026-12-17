'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/portal/shell';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Input,
  Skeleton,
  StatCard,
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
import { useSession } from '@/lib/session';
import { useAssetUrls } from '@/lib/media';
import { levelTypeLabel } from '@/components/student/status';

/**
 * My department (P39) — the department head's one view of everything they
 * lead: their courses and year levels, the sets in each course, the elected
 * officers (set, program-year and department slates) and the master student
 * list of the whole department.
 */

interface CourseRow {
  id: string;
  code: string;
  name: string;
  years: number;
  isActive: boolean;
  sections?: number;
  students?: number;
}

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  head: { id: string; name: string } | null;
  students: number;
  courses: CourseRow[];
}

interface DepartmentsPayload {
  ready: boolean;
  departments: DepartmentRow[];
}

interface OfficerRow {
  id: string;
  position: string;
  student: { id: string; name: string };
  section: { id: string; name: string; gradeLevel: string; program: string | null } | null;
}

interface DeptStudentRow {
  enrollmentId: string;
  studentId: string;
  name: string;
  sex: string | null;
  photoAssetId: string | null;
  section: { id: string; name: string; gradeLevel: string; program: string | null; levelType: string };
}

export function MyDepartment() {
  const { user } = useSession();
  const [payload, setPayload] = useState<DepartmentsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [students, setStudents] = useState<DeptStudentRow[] | null>(null);
  const [studentsError, setStudentsError] = useState<string | null>(null);

  const mine = useMemo(
    () => (payload?.departments ?? []).filter((d) => d.head?.id === user?.id),
    [payload, user?.id],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPayload(await api<DepartmentsPayload>('/academic/departments'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!mine.length) {
      setStudents(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setStudentsError(null);
      try {
        // Heads of multiple departments see the union — rare, but honest.
        const results = await Promise.all(
          mine.map(
            (d) =>
              api<{ students: DeptStudentRow[] }>(
                `/academic/department-students?departmentId=${d.id}`,
              ) as Promise<{ students: DeptStudentRow[] }>,
          ),
        );
        if (cancelled) return;
        const seen = new Set<string>();
        const union: DeptStudentRow[] = [];
        for (const result of results) {
          for (const row of result.students) {
            if (!seen.has(row.enrollmentId)) {
              seen.add(row.enrollmentId);
              union.push(row);
            }
          }
        }
        setStudents(union);
      } catch (e) {
        if (!cancelled) setStudentsError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mine]);

  const filtered = useMemo(() => {
    if (!students) return [];
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        (row.section.program ?? '').toLowerCase().includes(q) ||
        row.section.name.toLowerCase().includes(q) ||
        row.section.gradeLevel.toLowerCase().includes(q),
    );
  }, [students, query]);

  const photoIds = useMemo(
    () => (students ?? []).map((row) => row.photoAssetId),
    [students],
  );
  const photos = useAssetUrls(photoIds);

  if (loading) {
    return (
      <>
        <PageHeader title="My department" sub="Loading your department…" />
        <Skeleton className="h-72 rounded-2xl" />
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader title="My department" />
        <ErrorNote>{error}</ErrorNote>
        <div className="mt-3">
          <RetryButton onClick={() => void load()} loading={loading} />
        </div>
      </>
    );
  }

  if (payload && !payload.ready) {
    return (
      <>
        <PageHeader title="My department" />
        <Card>
          <EmptyState
            icon="graduationCap"
            title="College departments are not activated on this database yet"
            body="The owner runs scripts/db/012-college-structure.sql once and the whole college structure — departments, courses, sets, officers — lights up. No redeploy needed."
          />
        </Card>
      </>
    );
  }

  if (!mine.length) {
    return (
      <>
        <PageHeader title="My department" />
        <Card>
          <EmptyState
            icon="graduationCap"
            title="You are not heading a department yet"
            body="When the registrar appoints you as a department head, your department's courses, sets, officers and student list appear here."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="My department"
        sub={mine.map((d) => d.name).join(' · ')}
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Courses" value={mine.reduce((sum, d) => sum + d.courses.length, 0)} icon="bookOpen" />
        <StatCard
          label="Sets"
          value={mine.reduce((sum, d) => sum + d.courses.reduce((s, c) => s + (c.sections ?? 0), 0), 0)}
          icon="grid"
        />
        <StatCard
          label="Students"
          value={students?.length ?? mine.reduce((sum, d) => sum + d.students, 0)}
          icon="users"
        />
        <StatCard
          label="Departments"
          value={mine.length}
          icon="graduationCap"
          hint="You head these departments"
        />
      </div>

      <div className="space-y-5">
        {mine.map((department) => (
          <Card key={department.id}>
            <CardHeader
              title={department.name}
              sub={`${department.code} · ${department.courses.length} course${department.courses.length === 1 ? '' : 's'} · ${department.students} student${department.students === 1 ? '' : 's'}`}
              action={<Badge tone="purple">You are the department head</Badge>}
            />
            <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3">
              {department.courses.length ? (
                department.courses.map((course) => (
                  <div key={course.id} className="rounded-xl border border-hairline px-4 py-3">
                    <p className="text-[14px] font-semibold text-ink">{course.code}</p>
                    <p className="mt-0.5 text-[12px] text-ink-3">{course.name}</p>
                    <p className="mt-2 text-[12px] text-ink-2">
                      {course.years} year levels · {course.sections ?? 0} set
                      {(course.sections ?? 0) === 1 ? '' : 's'} · {course.students ?? 0} student
                      {(course.students ?? 0) === 1 ? '' : 's'}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-[13px] text-ink-3">
                  No courses under this department yet — the registrar adds them in Academic setup →
                  Departments.
                </p>
              )}
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-5">
        <CardHeader
          title="All students in my department"
          sub={
            students
              ? `${students.length} enrolled · searchable by name, course, set or year level`
              : 'Loading the department roster…'
          }
          action={
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search students…"
              className="w-[220px]"
              aria-label="Search department students"
            />
          }
        />
        {studentsError ? (
          <div className="px-5 pb-5">
            <ErrorNote>{studentsError}</ErrorNote>
          </div>
        ) : !students ? (
          <div className="px-5 pb-5">
            <Skeleton className="h-40 rounded-xl" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState
              icon="users"
              title={query ? 'No students match that search' : 'No enrolled students yet'}
              body={
                query
                  ? 'Try a name, a course code (BSIT), a set name or a year level.'
                  : 'Students appear here once they are enrolled in sets that belong to this department.'
              }
            />
          </div>
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Student</TH>
                  <TH>Course</TH>
                  <TH>Year level</TH>
                  <TH>Set</TH>
                </TR>
              </THead>
              <TBody>
                {filtered.map((row) => (
                  <TR key={row.enrollmentId}>
                    <TD>
                      <span className="flex items-center gap-2.5">
                        <Avatarish photo={row.photoAssetId ? photos[row.photoAssetId] : undefined} name={row.name} />
                        <span className="font-medium text-ink">{row.name}</span>
                      </span>
                    </TD>
                    <TD className="text-ink-2">{row.section.program ?? '—'}</TD>
                    <TD className="text-ink-2">{row.section.gradeLevel}</TD>
                    <TD>
                      <span className="text-ink-2">{row.section.name}</span>
                      <span className="ml-2 text-[12px] text-ink-3">
                        {levelTypeLabel(row.section.levelType)}
                      </span>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>
    </>
  );
}

/** A small identity avatar — the exact uploaded photo, or initials. */
function Avatarish({ photo, name }: { photo?: string; name: string }) {
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element -- signed per-request URL
    return (
      <img
        src={photo}
        alt=""
        className="h-7 w-7 rounded-full border border-hairline object-cover"
        loading="lazy"
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface text-[11px] font-semibold text-ink-2">
      {initials}
    </span>
  );
}
