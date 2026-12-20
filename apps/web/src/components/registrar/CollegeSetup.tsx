'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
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
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TableWrap,
  Textarea,
  Toggle,
} from '@/components/ui';
import { api } from '@/lib/api';
import { RetryButton } from '@/components/portal/retry';
import { useSession } from '@/lib/session';

/**
 * Registrar → College structure (P39).
 *
 * The college half of the school: departments → courses (programs) → sets,
 * each with its own officers, and a department head per department. Ported
 * from the legacy CollegeSetup; this schema ships the tables in lockstep with
 * the code, so the legacy `ready: false` degrade branch is gone.
 */

interface CourseRow {
  id: string;
  code: string;
  name: string;
  years: number;
  isActive: boolean;
  sections?: number;
  students?: number;
  department?: { id: string; code: string; name: string } | null;
}

interface DepartmentRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  head: { id: string; name: string } | null;
  subjects: number;
  students: number;
  courses: CourseRow[];
}

interface DepartmentsPayload {
  ready: boolean;
  departments: DepartmentRow[];
}

interface FacultyRef {
  id: string;
  name: string;
}

interface DeptStudentRow {
  enrollmentId: string;
  studentId: string;
  name: string;
  sex: string | null;
  photoAssetId: string | null;
  section: { id: string; name: string; gradeLevel: string; program: string | null; levelType: string };
}

/** Full structure control — mirrors the API's COLLEGE_WRITE. */
const COLLEGE_WRITE_ROLES = ['SUPER_ADMIN', 'CAMPUS_ADMIN', 'REGISTRAR', 'DEAN'];

export function CollegeSetup() {
  const { user } = useSession();
  const canWrite = !!user && COLLEGE_WRITE_ROLES.includes(user.role);

  const [payload, setPayload] = useState<DepartmentsPayload | null>(null);
  const [faculty, setFaculty] = useState<FacultyRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Failure surfaced INSIDE the open modal (the page-level note hides behind it).
  const [modalError, setModalError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [deptModal, setDeptModal] = useState(false);
  const [deptEdit, setDeptEdit] = useState<DepartmentRow | null>(null);
  const [deptForm, setDeptForm] = useState({ code: '', name: '', description: '', headUserId: '', isActive: true });
  const [courseFor, setCourseFor] = useState<DepartmentRow | null>(null);
  const [courseEdit, setCourseEdit] = useState<CourseRow | null>(null);
  const [courseForm, setCourseForm] = useState({ code: '', name: '', years: '4' });
  const [studentsFor, setStudentsFor] = useState<DepartmentRow | null>(null);
  const [students, setStudents] = useState<DeptStudentRow[] | null>(null);
  const [studentsLoading, setStudentsLoading] = useState(false);

  const reload = useCallback(async () => {
    setError(null);
    const [departments, facultyList] = await Promise.all([
      api<DepartmentsPayload>('/academic/departments'),
      api<FacultyRef[]>('/academic/faculty').catch(() => [] as FacultyRef[]),
    ]);
    setPayload(departments);
    setFaculty(facultyList);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await reload();
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setModalError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      // Modal flows surface the failure INSIDE the modal — the page-level
      // ErrorNote sits underneath the overlay and reads as a frozen form.
      const message = (e as Error).message;
      setModalError(message);
      setError(message);
    } finally {
      setBusy(null);
    }
  }

  async function saveDepartment() {
    await run('dept', async () => {
      const body = {
        name: deptForm.name.trim(),
        description: deptForm.description.trim() || null,
        headUserId: deptForm.headUserId || null,
        ...(deptEdit ? { isActive: deptForm.isActive } : {}),
      };
      if (deptEdit) {
        await api(`/academic/departments/${deptEdit.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        setNote(`Department ${deptForm.code.toUpperCase()} updated.`);
      } else {
        await api('/academic/departments', {
          method: 'POST',
          body: JSON.stringify({ ...body, code: deptForm.code.trim() }),
        });
        setNote(`Department ${deptForm.code.toUpperCase()} created.`);
      }
      await reload();
      setDeptModal(false);
      setDeptEdit(null);
      setModalError(null);
    });
  }

  async function saveCourse() {
    if (!courseFor) return;
    await run('course', async () => {
      if (courseEdit) {
        await api(`/academic/courses/${courseEdit.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: courseForm.name.trim(),
            years: Number(courseForm.years) || 4,
          }),
        });
        setNote(`Course ${courseForm.code.toUpperCase()} updated.`);
      } else {
        await api('/academic/courses', {
          method: 'POST',
          body: JSON.stringify({
            departmentId: courseFor.id,
            code: courseForm.code.trim(),
            name: courseForm.name.trim(),
            years: Number(courseForm.years) || 4,
          }),
        });
        setNote(`Course ${courseForm.code.toUpperCase()} added.`);
      }
      await reload();
      setCourseEdit(null);
      setCourseForm({ code: '', name: '', years: '4' });
      setCourseFor(null); // success closes — a cleared open modal read as "nothing happened"
      setModalError(null);
    });
  }

  async function linkSections() {
    await run('link', async () => {
      const result = await api<{ linked: number }>('/academic/departments/link-sections', {
        method: 'POST',
      });
      setNote(
        result.linked > 0
          ? `${result.linked} set${result.linked === 1 ? '' : 's'} linked to their courses.`
          : 'Every college set is already linked to a course.',
      );
      await reload();
    });
  }

  async function openStudents(department: DepartmentRow) {
    setStudentsFor(department);
    setStudents(null);
    setStudentsLoading(true);
    try {
      const result = await api<{ students: DeptStudentRow[] }>(
        `/academic/department-students?departmentId=${department.id}`,
      );
      setStudents(result.students);
    } catch (e) {
      setError((e as Error).message);
      setStudents([]);
    } finally {
      setStudentsLoading(false);
    }
  }

  if (loading) {
    return (
      <>
        <PageHeader title="College structure" sub="Loading departments…" />
        <Skeleton className="h-72 rounded-2xl" />
      </>
    );
  }

  const departments = payload?.departments ?? [];

  return (
    <>
      <PageHeader
        title="College structure"
        sub="Departments → courses (programs) → sets — with a department head over each"
      />

      <div className="space-y-5">
        {error && <ErrorNote>{error}</ErrorNote>}
        {note && !error && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success/5 px-4 py-3 text-[13px] text-success">
            <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{note}</span>
          </div>
        )}

        {canWrite && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setDeptEdit(null);
                setDeptForm({ code: '', name: '', description: '', headUserId: '', isActive: true });
                setModalError(null);
                setDeptModal(true);
              }}
            >
              <Icon name="plus" className="h-4 w-4" />
              New department
            </Button>
            <Button variant="secondary" loading={busy === 'link'} onClick={() => void linkSections()}>
              <Icon name="checkCircle" className="h-4 w-4" />
              Link existing sets to courses
            </Button>
            <p className="text-[12px] text-ink-3">
              Links college sets like “BSIT-1-A” to their course by matching the program label (BSIT).
            </p>
          </div>
        )}

        {departments.length === 0 ? (
          <Card>
            <EmptyState
              icon="graduationCap"
              title="No departments yet"
              body="Create the college departments first (for example College of Computer Studies), then add their courses — BSIT, BSCS and so on. JHS and SHS campuses do not need any."
              action={
                canWrite ? (
                  <Button
                    onClick={() => {
                      setDeptEdit(null);
                      setDeptForm({ code: '', name: '', description: '', headUserId: '', isActive: true });
                      setDeptModal(true);
                    }}
                  >
                    <Icon name="plus" className="h-4 w-4" />
                    New department
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : (
          departments.map((department) => (
            <Card key={department.id}>
              <CardHeader
                title={department.name}
                sub={[
                  department.code,
                  department.courses.length
                    ? `${department.courses.length} course${department.courses.length === 1 ? '' : 's'}`
                    : 'no courses yet',
                  `${department.students} student${department.students === 1 ? '' : 's'}`,
                  department.head ? `Head: ${department.head.name}` : 'No department head yet',
                ].join(' · ')}
                action={
                  <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
                    {!department.isActive && <Badge tone="gray">Inactive</Badge>}
                    <Button variant="secondary" size="sm" onClick={() => void openStudents(department)}>
                      <Icon name="users" className="h-3.5 w-3.5" />
                      Students
                    </Button>
                    {canWrite && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setCourseFor(department);
                            setCourseEdit(null);
                            setCourseForm({ code: '', name: '', years: '4' });
                          }}
                        >
                          <Icon name="plus" className="h-3.5 w-3.5" />
                          Add course
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDeptEdit(department);
                            setDeptForm({
                              code: department.code,
                              name: department.name,
                              description: department.description ?? '',
                              headUserId: department.head?.id ?? '',
                              isActive: department.isActive,
                            });
                            setDeptModal(true);
                          }}
                        >
                          Edit
                        </Button>
                      </>
                    )}
                  </div>
                }
              />
              {department.courses.length ? (
                <TableWrap>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Course</TH>
                        <TH>Full name</TH>
                        <TH>Years</TH>
                        <TH align="right">Sets</TH>
                        <TH align="right">Students</TH>
                        {canWrite && <TH />}
                      </TR>
                    </THead>
                    <TBody>
                      {department.courses.map((course) => (
                        <TR key={course.id}>
                          <TD>
                            <span className="font-medium text-ink">{course.code}</span>
                            {!course.isActive && (
                              <span className="ml-2">
                                <Badge tone="gray">Inactive</Badge>
                              </span>
                            )}
                          </TD>
                          <TD className="text-ink-2">{course.name}</TD>
                          <TD className="tabular-nums">{course.years}</TD>
                          <TD align="right" className="tabular-nums">
                            {course.sections ?? 0}
                          </TD>
                          <TD align="right" className="tabular-nums">
                            {course.students ?? 0}
                          </TD>
                          {canWrite && (
                            <TD align="right">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setCourseFor(department);
                                  setCourseEdit(course);
                                  setCourseForm({ code: course.code, name: course.name, years: String(course.years) });
                                }}
                              >
                                Edit
                              </Button>
                            </TD>
                          )}
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableWrap>
              ) : (
                <div className="px-5 pb-5">
                  <p className="text-[13px] text-ink-3">
                    No courses yet — add the programs this department runs (BSIT, BSCS…). Sets and
                    officers hang off courses.
                  </p>
                </div>
              )}
            </Card>
          ))
        )}
      </div>

      {/* ------------------------------ department modal ----------------------------- */}
      <Modal
        open={deptModal}
        onClose={() => setDeptModal(false)}
        title={deptEdit ? `Edit ${deptEdit.name}` : 'New department'}
      >
        <div className="space-y-4">
          {modalError && busy !== 'dept' && <ErrorNote>{modalError}</ErrorNote>}
          <Field label="Short code" hint="Shown on chips and lists — CCS, COEd, CBA.">
            <Input
              value={deptForm.code}
              disabled={!!deptEdit}
              onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
              placeholder="CCS"
            />
          </Field>
          <Field label="Department name">
            <Input
              value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              placeholder="College of Computer Studies"
            />
          </Field>
          <Field label="Description" hint="Optional.">
            <Textarea
              value={deptForm.description}
              maxLength={400}
              onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
              rows={3}
            />
          </Field>
          <Field label="Department head" hint="The teacher or dean responsible for this department's students, sets and officers.">
            <Select
              value={deptForm.headUserId}
              onChange={(e) => setDeptForm({ ...deptForm, headUserId: e.target.value })}
            >
              <option value="">— No head appointed yet —</option>
              {faculty.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
          {deptEdit && (
            <Toggle
              checked={deptForm.isActive}
              onChange={(next) => setDeptForm({ ...deptForm, isActive: next })}
              label="Active department"
            />
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setDeptModal(false)}>
              Cancel
            </Button>
            <Button loading={busy === 'dept'} onClick={() => void saveDepartment()}>
              {deptEdit ? 'Save changes' : 'Create department'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* -------------------------------- course modal ------------------------------- */}
      <Modal
        open={!!courseFor}
        onClose={() => setCourseFor(null)}
        title={courseEdit ? `Edit ${courseEdit.code}` : `Add course to ${courseFor?.name ?? ''}`}
      >
        <div className="space-y-4">
          {modalError && busy !== 'course' && <ErrorNote>{modalError}</ErrorNote>}
          <Field label="Course code" hint="The program label students see — BSIT, BSCS, BSN.">
            <Input
              value={courseForm.code}
              disabled={!!courseEdit}
              onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })}
              placeholder="BSIT"
            />
          </Field>
          <Field label="Full course name">
            <Input
              value={courseForm.name}
              onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
              placeholder="Bachelor of Science in Information Technology"
            />
          </Field>
          <Field label="Year levels" hint="How many years the program runs.">
            <Input
              type="number"
              min={1}
              max={6}
              value={courseForm.years}
              onChange={(e) => setCourseForm({ ...courseForm, years: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCourseFor(null)}>
              Cancel
            </Button>
            <Button loading={busy === 'course'} onClick={() => void saveCourse()}>
              {courseEdit ? 'Save changes' : 'Add course'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ------------------------------ students modal ------------------------------- */}
      <Modal
        open={!!studentsFor}
        onClose={() => setStudentsFor(null)}
        title={`Students of ${studentsFor?.name ?? ''}`}
        width="max-w-2xl"
      >
        {studentsLoading ? (
          <Skeleton className="h-64 rounded-xl" />
        ) : students && students.length ? (
          <TableWrap className="max-h-[60vh] overflow-y-auto">
            <Table>
              <THead>
                <TR>
                  <TH>Student</TH>
                  <TH>Set</TH>
                  <TH>Year level</TH>
                  <TH>Course</TH>
                </TR>
              </THead>
              <TBody>
                {students.map((row) => (
                  <TR key={row.enrollmentId}>
                    <TD className="font-medium text-ink">{row.name}</TD>
                    <TD>{row.section.name}</TD>
                    <TD>{row.section.gradeLevel}</TD>
                    <TD>{row.section.program ?? '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        ) : (
          <EmptyState
            icon="users"
            title="No enrolled students yet"
            body="Students appear here once they are enrolled in sets that belong to this department's courses."
          />
        )}
      </Modal>
    </>
  );
}
