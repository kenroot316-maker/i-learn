'use client';

import { Icon } from '@/components/icons';
import { Field, Input, Textarea } from '@/components/ui';
import { Notice } from '@/components/vote/bits';
import { formatDate } from '@/lib/format';
import {
  APPLICANT_TYPES,
  COLLEGE_PROGRAMS,
  GRADES,
  LEVELS,
  PRIOR_STRANDS,
  SEX_OPTIONS,
  SHS_TRACKS,
  departmentFor,
  gradeLabel,
  programLabel,
  strandLabel,
  strandsFor,
  trackLabel,
} from '../_lib/levels';
import type { AcademicLevelType, DocumentView, RequirementView } from '../_lib/types';
import { ContactCard, Detail, DetailGrid, SelectField, TextField, ChoiceGroup } from './bits';
import { DocumentChecklist } from './documents';
import { blockingDocuments, err, type StepProps } from './fields';

/**
 * The five steps of the wizard, one export each.
 *
 * Every step is handed the same `{ values, set, errors }` and owns exactly one
 * slice of the draft — no step reads another's fields except to display them on
 * the review screen. The level branch is the interesting one: `LevelStep` does
 * not merely hide the fields that do not apply, it **clears** them when the
 * level changes, because a JHS payload that still carries a leftover `strand`
 * from a moment ago is a data-integrity bug the server will (correctly) reject.
 */

/* ------------------------------ 1. the learner ----------------------------- */

export function LearnerStep({ values, set, errors }: StepProps) {
  return (
    <div className="space-y-6">
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="First name"
          required
          value={values.firstName}
          onChange={(firstName) => set({ firstName })}
          error={err(errors, 'firstName')}
          autoComplete="given-name"
          placeholder="Maria"
        />
        <TextField
          label="Middle name"
          value={values.middleName}
          onChange={(middleName) => set({ middleName })}
          autoComplete="additional-name"
          hint="Leave blank if there is none."
        />
        <TextField
          label="Last name"
          required
          value={values.lastName}
          onChange={(lastName) => set({ lastName })}
          error={err(errors, 'lastName')}
          autoComplete="family-name"
          placeholder="Santos"
        />
        <SelectField
          label="Sex"
          required
          value={values.sex}
          onChange={(sex) => set({ sex })}
          options={SEX_OPTIONS.map((option) => ({ value: option, label: option }))}
          error={err(errors, 'sex')}
        />
        <TextField
          label="Date of birth"
          required
          type="date"
          value={values.birthDate}
          onChange={(birthDate) => set({ birthDate })}
          error={err(errors, 'birthDate')}
          hint="As printed on the birth certificate."
        />
        <TextField
          label="Place of birth"
          value={values.birthPlace}
          onChange={(birthPlace) => set({ birthPlace })}
          placeholder="City or municipality"
        />
        <TextField
          label="Nationality"
          required
          value={values.nationality}
          onChange={(nationality) => set({ nationality })}
          error={err(errors, 'nationality')}
          placeholder="Filipino"
        />
        <TextField
          label="LRN (Learner Reference Number)"
          value={values.lrn}
          onChange={(lrn) => set({ lrn: lrn.replace(/[^0-9]/g, '') })}
          hint="Optional — many learners do not have one yet. 12 digits."
          inputMode="numeric"
          maxLength={12}
          placeholder="136…"
        />
      </div>

      <div className="border-t border-hairline pt-6">
        <h3 className="text-[15px] font-medium text-ink">Home address</h3>
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          <TextField
            label="House number and street"
            value={values.addressStreet}
            onChange={(addressStreet) => set({ addressStreet })}
            className="sm:col-span-2"
          />
          <TextField
            label="Barangay"
            value={values.addressBarangay}
            onChange={(addressBarangay) => set({ addressBarangay })}
          />
          <TextField
            label="City or municipality"
            value={values.addressCity}
            onChange={(addressCity) => set({ addressCity })}
          />
          <TextField
            label="Province"
            value={values.addressProvince}
            onChange={(addressProvince) => set({ addressProvince })}
          />
        </div>
      </div>

      <div className="border-t border-hairline pt-6">
        <Field
          label="Religion"
          hint="Optional, and never used to decide an application. Asked only because some campuses request it — religious affiliation is sensitive personal information under the Data Privacy Act."
        >
          <Textarea
            value={values.religion}
            onChange={(event) => set({ religion: event.target.value })}
            rows={2}
            placeholder="Optional"
          />
        </Field>
      </div>
    </div>
  );
}

/* ---------------------------- 2. level and type ---------------------------- */

export function LevelStep({
  values,
  set,
  errors,
  levelTypes,
}: StepProps & { levelTypes: AcademicLevelType[] }) {
  const offered = levelTypes.length > 0 ? levelTypes : (Object.keys(LEVELS) as AcademicLevelType[]);
  const isTransferee = values.applicantType === 'TRANSFEREE' || values.applicantType === 'RETURNING';

  /** Changing the level clears every branch-specific field, not just hides it. */
  function chooseLevel(levelType: AcademicLevelType | '') {
    if (!levelType || levelType === values.levelType) return;
    set({
      levelType,
      gradeLevel: '',
      program: '',
      track: '',
      department: '',
      priorStrand: '',
      alternateProgram: '',
    });
  }

  return (
    <div className="space-y-7">
      <ChoiceGroup
        name="Who is applying"
        value={values.applicantType}
        onChange={(applicantType) => {
          const keep = applicantType === 'TRANSFEREE' || applicantType === 'RETURNING';
          set({
            applicantType,
            // A new learner has no previous school; do not leave stale answers behind.
            ...(keep
              ? {}
              : { previousSchool: '', previousSchoolAddress: '', lastGradeCompleted: '' }),
          });
        }}
        options={APPLICANT_TYPES.map((type) => ({
          value: type.value,
          label: type.label,
          blurb: type.blurb,
          icon:
            type.value === 'NEW_STUDENT' ? 'user' : type.value === 'TRANSFEREE' ? 'building' : 'refresh',
        }))}
      />
      {err(errors, 'applicantType') && (
        <p className="text-[13px] text-danger">{err(errors, 'applicantType')}</p>
      )}

      <div className="border-t border-hairline pt-6">
        <ChoiceGroup
          name="Level"
          value={values.levelType}
          onChange={chooseLevel}
          columns
          options={offered.map((level) => ({
            value: level,
            label: LEVELS[level].label,
            blurb: LEVELS[level].blurb,
            icon: level === 'JHS' ? 'book' : level === 'SHS' ? 'bookOpen' : 'graduationCap',
          }))}
        />
        {err(errors, 'levelType') && (
          <p className="mt-2 text-[13px] text-danger">{err(errors, 'levelType')}</p>
        )}
      </div>

      {values.levelType && (
        <div className="border-t border-hairline pt-6">
          <h3 className="text-[15px] font-medium text-ink">
            {values.levelType === 'COLLEGE' ? 'Program' : 'Grade level'}
          </h3>
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            {/* JUNIOR HIGH — a grade and nothing else. No track, no program. */}
            {values.levelType === 'JHS' && (
              <SelectField
                label="Grade level"
                required
                value={values.gradeLevel}
                onChange={(gradeLevel) => set({ gradeLevel })}
                options={GRADES.JHS.map((grade) => ({ value: grade, label: gradeLabel(grade) }))}
                error={err(errors, 'gradeLevel')}
              />
            )}

            {/* SENIOR HIGH — a grade, a track, and the strand inside that track. */}
            {values.levelType === 'SHS' && (
              <>
                <SelectField
                  label="Grade level"
                  required
                  value={values.gradeLevel}
                  onChange={(gradeLevel) => set({ gradeLevel })}
                  options={GRADES.SHS.map((grade) => ({ value: grade, label: gradeLabel(grade) }))}
                  error={err(errors, 'gradeLevel')}
                />
                <SelectField
                  label="Track"
                  required
                  value={values.track}
                  onChange={(track) => set({ track, program: '', alternateProgram: '' })}
                  options={SHS_TRACKS}
                  error={err(errors, 'track')}
                />
                <SelectField
                  label="Strand"
                  required
                  value={values.program}
                  onChange={(program) => set({ program })}
                  options={strandsFor(values.track).map((strand) => ({
                    value: strand,
                    label: strandLabel(strand),
                  }))}
                  placeholder={values.track ? 'Choose a strand' : 'Choose a track first'}
                  error={err(errors, 'program')}
                  hint="The strand options follow the track you picked."
                />
                <SelectField
                  label="Second-choice strand"
                  value={values.alternateProgram}
                  onChange={(alternateProgram) => set({ alternateProgram })}
                  options={strandsFor(values.track).map((strand) => ({
                    value: strand,
                    label: strandLabel(strand),
                  }))}
                  placeholder="Optional"
                  hint="Used only if your first choice is full."
                />
              </>
            )}

            {/* COLLEGE — a year, a program, and the department the program belongs to. */}
            {values.levelType === 'COLLEGE' && (
              <>
                <SelectField
                  label="Year level"
                  required
                  value={values.gradeLevel}
                  onChange={(gradeLevel) => set({ gradeLevel })}
                  options={GRADES.COLLEGE.map((year) => ({ value: year, label: year }))}
                  error={err(errors, 'gradeLevel')}
                />
                <SelectField
                  label="Program"
                  required
                  value={values.program}
                  onChange={(program) =>
                    // The department is derived, never a second question.
                    set({ program, department: departmentFor(program) ?? '' })
                  }
                  options={COLLEGE_PROGRAMS.map((entry) => ({
                    value: entry.program,
                    label: entry.label,
                  }))}
                  error={err(errors, 'program')}
                />
                {values.program && (
                  <div className="sm:col-span-2">
                    <div className="rounded-xl border border-hairline bg-surface/60 px-4 py-3">
                      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">
                        Department
                      </p>
                      <p className="mt-1 text-[14px] text-ink">
                        {departmentFor(values.program) ?? '—'}
                      </p>
                    </div>
                  </div>
                )}
                <SelectField
                  label="Strand finished in Senior High"
                  value={values.priorStrand}
                  onChange={(priorStrand) => set({ priorStrand })}
                  options={PRIOR_STRANDS.map((strand) => ({
                    value: strand,
                    label: strandLabel(strand),
                  }))}
                  placeholder="Optional"
                />
                <SelectField
                  label="Second-choice program"
                  value={values.alternateProgram}
                  onChange={(alternateProgram) => set({ alternateProgram })}
                  options={COLLEGE_PROGRAMS.map((entry) => ({
                    value: entry.program,
                    label: entry.label,
                  }))}
                  placeholder="Optional"
                  hint="Used only if your first choice is full."
                />
              </>
            )}
          </div>
        </div>
      )}

      {isTransferee && (
        <div className="border-t border-hairline pt-6">
          <h3 className="text-[15px] font-medium text-ink">The school before this one</h3>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            We need this to request the permanent record directly — you will not be asked to bring
            it.
          </p>
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <TextField
              label="Previous school"
              required
              value={values.previousSchool}
              onChange={(previousSchool) => set({ previousSchool })}
              error={err(errors, 'previousSchool')}
            />
            <TextField
              label="Last grade or year completed"
              value={values.lastGradeCompleted}
              onChange={(lastGradeCompleted) => set({ lastGradeCompleted })}
              placeholder="e.g. G10, 2nd Year"
            />
            <TextField
              label="Previous school address"
              value={values.previousSchoolAddress}
              onChange={(previousSchoolAddress) => set({ previousSchoolAddress })}
              className="sm:col-span-2"
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------- 3. parent or guardian ------------------------ */

const RELATIONS = ['Mother', 'Father', 'Guardian', 'Grandparent', 'Sibling', 'Other relative'];

export function GuardianStep({ values, set, errors }: StepProps) {
  return (
    <div className="space-y-6">
      <Notice tone="info">
        A learner under 18 cannot give the consent the Data Privacy Act requires — the parent or
        legal guardian does. Use the name of the person who is enrolling the learner.
      </Notice>

      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="Full name"
          required
          value={values.guardianName}
          onChange={(guardianName) => set({ guardianName })}
          error={err(errors, 'guardianName')}
          className="sm:col-span-2"
          placeholder="Jose Santos"
        />
        <SelectField
          label="Relationship to the learner"
          required
          value={values.guardianRelation}
          onChange={(guardianRelation) => set({ guardianRelation })}
          options={RELATIONS.map((relation) => ({ value: relation, label: relation }))}
          error={err(errors, 'guardianRelation')}
        />
        <TextField
          label="Mobile number"
          required
          type="tel"
          value={values.guardianPhone}
          onChange={(guardianPhone) => set({ guardianPhone })}
          error={err(errors, 'guardianPhone')}
          inputMode="tel"
          placeholder="0917 000 0000"
          hint="The school calls this number."
        />
        <TextField
          label="Email address"
          type="email"
          value={values.guardianEmail}
          onChange={(guardianEmail) => set({ guardianEmail })}
          error={err(errors, 'guardianEmail')}
          inputMode="email"
          autoComplete="email"
          className="sm:col-span-2"
          hint="Optional, but it is the fastest way to receive the exam schedule."
        />
      </div>
    </div>
  );
}

/* ------------------------------ 4. documents ------------------------------ */

export function DocumentsStep({
  items,
  busyCode,
  onUpload,
  onDefer,
  requirements,
}: {
  items: DocumentView[];
  busyCode: string | null;
  onUpload: (code: string, file: File) => Promise<void>;
  onDefer: (code: string) => Promise<void>;
  requirements: RequirementView[];
}) {
  return (
    <div className="space-y-5">
      {requirements.some((requirement) => requirement.mode === 'SCHOOL_REQUESTS') && (
        <Notice tone="info">
          Items marked <span className="font-medium">School will request</span> are fetched from your
          previous school for you. DepEd requires the permanent record to move school to school, so
          you will not be asked to carry it.
        </Notice>
      )}
      <DocumentChecklist
        items={items}
        busyCode={busyCode}
        onUpload={onUpload}
        onDefer={onDefer}
      />
    </div>
  );
}

/* -------------------------- 5. review and submit -------------------------- */

export function ReviewStep({
  values,
  errors,
  consentName,
  onConsentName,
  items,
  privacyNoticeVersion,
  retentionDays,
  contact,
}: StepProps & {
  consentName: string;
  onConsentName: (next: string) => void;
  items: DocumentView[];
  privacyNoticeVersion: string;
  retentionDays: number;
  contact: { office?: string | null; phone?: string | null; email?: string | null; hours?: string | null };
}) {
  const blockers = blockingDocuments(items);
  const level = values.levelType ? LEVELS[values.levelType].label : '—';

  const levelDetail = (() => {
    if (values.levelType === 'SHS') {
      return `${gradeLabel(values.gradeLevel)} · ${trackLabel(values.track)} · ${strandLabel(values.program)}`;
    }
    if (values.levelType === 'COLLEGE') {
      return `${values.gradeLevel} · ${programLabel(values.program)} · ${values.department || '—'}`;
    }
    return values.gradeLevel ? gradeLabel(values.gradeLevel) : '—';
  })();

  return (
    <div className="space-y-6">
      {blockers.length > 0 && (
        <Notice tone="warning">
          {blockers.length === 1
            ? `“${blockers[0].label}” is still outstanding. Upload it, or go back and tell us you will bring it — you can enrol conditionally with an Affidavit of Undertaking.`
            : `${blockers.length} required documents are still outstanding. Upload them, or go back and defer them — you can enrol conditionally with an Affidavit of Undertaking.`}
        </Notice>
      )}

      <DetailGrid>
        <Detail label="Applicant" value={`${values.firstName} ${values.lastName}`.trim()} />
        <Detail label="Date of birth" value={values.birthDate ? formatDate(values.birthDate) : '—'} />
        <Detail label="Level" value={level} />
        <Detail label="Grade / year and program" value={levelDetail} />
        <Detail label="Sex" value={values.sex} />
        <Detail label="Nationality" value={values.nationality} />
        <Detail
          label="Home address"
          wide
          value={[
            values.addressStreet,
            values.addressBarangay,
            values.addressCity,
            values.addressProvince,
          ]
            .map((part) => part.trim())
            .filter(Boolean)
            .join(', ')}
        />
        <Detail label="Parent or guardian" value={values.guardianName} />
        <Detail label="Relationship" value={values.guardianRelation} />
        <Detail label="Mobile number" value={values.guardianPhone} />
        <Detail label="Email address" value={values.guardianEmail} />
        {(values.applicantType === 'TRANSFEREE' || values.applicantType === 'RETURNING') && (
          <Detail label="Previous school" wide value={values.previousSchool} />
        )}
        <Detail label="Religion" wide value={values.religion} />
      </DetailGrid>

      <div className="border-t border-hairline pt-6">
        <h3 className="text-[15px] font-medium text-ink">Documents you are sending</h3>
        <ul className="mt-3 divide-y divide-hairline rounded-2xl border border-hairline bg-white">
          {items.map((item) => (
            <li key={item.code} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <Icon
                name={
                  item.mode === 'SCHOOL_REQUESTS'
                    ? 'building'
                    : item.mode === 'DECLARE'
                      ? 'clipboardCheck'
                      : 'upload'
                }
                className="h-4 w-4 shrink-0 text-ink-3"
              />
              <span className="min-w-0 flex-1 text-[14px] text-ink">{item.label}</span>
              <span className="text-[13px] text-ink-3">
                {item.mode === 'SCHOOL_REQUESTS'
                  ? 'We will request it'
                  : item.mode === 'DECLARE'
                    ? 'Bring on enrolment day'
                    : item.status === 'UPLOADED'
                      ? 'Uploaded'
                      : item.status === 'DEFERRED'
                        ? 'You will bring it'
                        : 'Still needed'}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-hairline pt-6">
        <Field
          label="Type your full name to give consent"
          required
          error={err(errors, 'consentName')}
          hint="The parent or legal guardian named above. This is the acknowledgement the Data Privacy Act requires, and it is recorded with the date."
        >
          <Input
            value={consentName}
            onChange={(event) => onConsentName(event.target.value)}
            autoComplete="name"
            placeholder={values.guardianName || 'Your full name'}
          />
        </Field>

        <p className="mt-4 text-[13px] leading-relaxed text-ink-2">
          By typing your name you confirm the information above is true, and you agree to the
          processing of the learner’s personal information for admission under the school’s privacy
          notice (version {privacyNoticeVersion}). Identity documents you upload are deleted{' '}
          {retentionDays} days after the application is decided. You can ask the registrar to
          correct or delete your information at any time.
        </p>
      </div>

      <ContactCard
        contact={contact}
        title="Something not right?"
        lead="Check with the office before you submit — it is easier to fix now than after."
      />
    </div>
  );
}
