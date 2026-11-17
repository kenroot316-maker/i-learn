/**
 * I5 — schedule conflict detection for teaching loads (pure core).
 *
 * Split out of academic.service so the rules stay unit-testable: the service
 * calls these inside its transaction, after the RLS-scoped probe has loaded
 * every other SectionSubject in the same campus + term.
 *
 * Day codes are DepEd-style meeting-day strings ('MTH', 'MWF', 'TF') that
 * expand via academic.util.dayTokens — so 'MTH 07:30-08:30' collides with
 * 'M 08:00-09:00' (shared Monday) but not with 'TF 07:30-08:30'.
 * Times are zero-padded 24-hour 'HH:MM', so plain string comparison orders
 * them correctly.
 */
import { ScheduleEntry, dayTokens } from './academic.util';

/** Rows that fail validation: bad clock format, or start not before end. */
export function invalidScheduleEntries(entries: ScheduleEntry[]): ScheduleEntry[] {
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  return entries.filter(
    (entry) =>
      !dayTokens(entry.day).length ||
      !clock.test(entry.start) ||
      !clock.test(entry.end) ||
      entry.start >= entry.end,
  );
}

export interface ConflictCandidate {
  sectionId: string;
  facultyId: string | null;
  schedule: ScheduleEntry[];
}

export interface ExistingLoad {
  id: string;
  subjectCode: string;
  sectionId: string;
  sectionName: string;
  facultyId: string | null;
  facultyName: string | null;
  schedule: ScheduleEntry[];
}

export interface LoadConflict {
  kind: 'faculty' | 'section' | 'room';
  loadId: string;
  message: string;
}

function overlaps(a: ScheduleEntry, b: ScheduleEntry): boolean {
  const shared = dayTokens(a.day).filter((token) => dayTokens(b.day).includes(token));
  if (!shared.length) return false;
  return a.start < b.end && b.start < a.end;
}

function timeBand(entry: ScheduleEntry): string {
  return `${entry.start}–${entry.end}${entry.room ? ` (${entry.room})` : ''}`;
}

/**
 * Conflicts between the load being written and every existing load in scope.
 * Faculty and section conflicts are hard errors; room conflicts fire only when
 * an actual room was set on both rows. First conflict per (kind, loadId) wins —
 * one clear message per clashing load, not a combinatorial list.
 */
export function findScheduleConflicts(
  candidate: ConflictCandidate,
  existing: ExistingLoad[],
): LoadConflict[] {
  const out = new Map<string, LoadConflict>();
  for (const load of existing) {
    for (const entry of candidate.schedule) {
      for (const other of load.schedule) {
        if (!overlaps(entry, other)) continue;
        const sameFaculty =
          candidate.facultyId !== null &&
          load.facultyId !== null &&
          candidate.facultyId === load.facultyId;
        if (sameFaculty && !out.has(`faculty:${load.id}`)) {
          out.set(`faculty:${load.id}`, {
            kind: 'faculty',
            loadId: load.id,
            message:
              `The teacher already has ${load.subjectCode} for ${load.sectionName} ` +
              `on ${other.day} ${timeBand(other)}`,
          });
        }
        if (candidate.sectionId === load.sectionId && !out.has(`section:${load.id}`)) {
          out.set(`section:${load.id}`, {
            kind: 'section',
            loadId: load.id,
            message:
              `${load.sectionName} already has ${load.subjectCode} ` +
              `on ${other.day} ${timeBand(other)}`,
          });
        }
        const roomLabel = entry.room?.trim() ?? '';
        const sameRoom =
          roomLabel !== '' &&
          other.room !== null &&
          other.room.trim().toLowerCase() === roomLabel.toLowerCase();
        if (sameRoom && !out.has(`room:${load.id}`)) {
          out.set(`room:${load.id}`, {
            kind: 'room',
            loadId: load.id,
            message:
              `Room ${roomLabel} is already booked for ${load.subjectCode} ` +
              `(${load.sectionName}) on ${other.day} ${timeBand(other)}`,
          });
        }
      }
    }
  }
  return [...out.values()];
}
