'use client';

import { useState } from 'react';
import { Badge, Field, Input, cn } from '@/components/ui';
import { ELIGIBLE_ROLE_OPTIONS, type EligibilityOptions } from './helpers';

/** The four narrowing lists, exactly as the API stores them. Empty = no narrowing. */
export interface EligibilityDraft {
  roles: string[];
  levelTypes: string[];
  gradeLevels: string[];
  programs: string[];
}

export const EMPTY_ELIGIBILITY: EligibilityDraft = {
  roles: [],
  levelTypes: [],
  gradeLevels: [],
  programs: [],
};

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}

function Chip({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        'rounded-full border px-3 py-1.5 text-[13px] font-medium',
        'transition-all duration-apple ease-apple',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:outline-none',
        active
          ? 'border-ink bg-ink text-white'
          : 'border-hairline bg-white text-ink-2 hover:border-ink/25 hover:text-ink',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Who may vote.
 *
 * Four lists, all optional narrowing over the role buckets, exactly as the API
 * stores them: roles are the base (students, faculty, parents), and levels /
 * grades / programs cut the set down. An empty list means "no narrowing", which
 * is why "Nobody" is only ever produced by an empty *role* list.
 */
export function EligibilityPicker({
  value,
  onChange,
  options,
  disabled = false,
  disabledReason,
}: {
  value: EligibilityDraft;
  onChange: (next: EligibilityDraft) => void;
  options: EligibilityOptions;
  /** True once the roll is sealed — eligibility is frozen from then on. */
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [programDraft, setProgramDraft] = useState('');

  // Grades narrow to the chosen levels; with no level chosen, every grade the
  // campus runs is offered, because "any level" is a real answer.
  const gradeChoices =
    value.levelTypes.length > 0
      ? value.levelTypes.flatMap((type) => options.gradeLevelsByType[type] ?? [])
      : options.gradeLevels;
  const grades = [...new Set(gradeChoices)];

  function addProgram() {
    const next = programDraft.trim();
    if (!next) return;
    if (!value.programs.some((program) => program.toLowerCase() === next.toLowerCase())) {
      onChange({ ...value, programs: [...value.programs, next] });
    }
    setProgramDraft('');
  }

  return (
    <div className={cn('space-y-5', disabled && 'opacity-70')}>
      {disabled && disabledReason && (
        <p className="rounded-xl border border-hairline bg-surface/60 px-4 py-3 text-[13px] text-ink-2">
          {disabledReason}
        </p>
      )}

      <Field
        label="Who may vote"
        required
        hint="At least one group. This is the roll — it is sealed the moment voting opens."
      >
        <div className="flex flex-wrap gap-2">
          {ELIGIBLE_ROLE_OPTIONS.map((role) => (
            <Chip
              key={role.value}
              active={value.roles.includes(role.value)}
              disabled={disabled}
              onClick={() => onChange({ ...value, roles: toggle(value.roles, role.value) })}
            >
              {role.label}
            </Chip>
          ))}
        </div>
      </Field>

      <Field
        label="Levels"
        hint={
          options.loading
            ? 'Reading this campus’s sections…'
            : 'Optional. Leave empty for every level on the campus.'
        }
      >
        <div className="flex flex-wrap gap-2">
          {options.levelTypes.length === 0 && !options.loading ? (
            <p className="text-[13px] text-ink-3">This campus has no sections yet.</p>
          ) : (
            options.levelTypes.map((type) => (
              <Chip
                key={type}
                active={value.levelTypes.includes(type)}
                disabled={disabled}
                onClick={() => {
                  const levelTypes = toggle(value.levelTypes, type);
                  // Dropping a level must drop its grades too, or the roll would
                  // silently keep a narrowing the operator can no longer see.
                  const gradeLevels = value.gradeLevels.filter((grade) =>
                    levelTypes.length === 0
                      ? true
                      : levelTypes.some((next) =>
                          (options.gradeLevelsByType[next] ?? []).includes(grade),
                        ),
                  );
                  onChange({ ...value, levelTypes, gradeLevels });
                }}
              >
                {type}
              </Chip>
            ))
          )}
        </div>
      </Field>

      {grades.length > 0 && (
        <Field label="Grade levels" hint="Optional. Narrows the chosen levels further.">
          <div className="flex flex-wrap gap-2">
            {grades.map((grade) => (
              <Chip
                key={grade}
                active={value.gradeLevels.includes(grade)}
                disabled={disabled}
                onClick={() => onChange({ ...value, gradeLevels: toggle(value.gradeLevels, grade) })}
              >
                {grade}
              </Chip>
            ))}
          </div>
        </Field>
      )}

      <Field
        label="Programs"
        hint="Optional. SHS strands and college programs, e.g. STEM or BSIT."
      >
        <div className="flex flex-wrap items-center gap-2">
          {value.programs.map((program) => (
            <Chip
              key={program}
              active
              disabled={disabled}
              onClick={() => onChange({ ...value, programs: toggle(value.programs, program) })}
            >
              {program}
            </Chip>
          ))}
          {value.programs.length === 0 && options.programs.length > 0 && (
            <span className="text-[13px] text-ink-3">Any program</span>
          )}
        </div>
        {!disabled && (
          <>
            <div className="mt-2.5 flex items-center gap-2">
              <Input
                value={programDraft}
                onChange={(event) => setProgramDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addProgram();
                  }
                }}
                placeholder="Type a strand or program, then Enter"
                className="max-w-xs"
              />
              <button
                type="button"
                onClick={addProgram}
                disabled={!programDraft.trim()}
                className="text-[13px] font-medium text-accent disabled:opacity-40"
              >
                Add
              </button>
            </div>
            {options.programs.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-ink-3">On this campus:</span>
                {options.programs
                  .filter((program) => !value.programs.includes(program))
                  .map((program) => (
                    <button
                      key={program}
                      type="button"
                      onClick={() => onChange({ ...value, programs: [...value.programs, program] })}
                    >
                      <Badge tone="gray">{program}</Badge>
                    </button>
                  ))}
              </div>
            )}
          </>
        )}
      </Field>

      {options.error && (
        <p className="text-[12px] leading-relaxed text-ink-3">
          Level, grade and program options could not be read ({options.error}). Role buckets
          still work; the API validates every list on save either way.
        </p>
      )}
    </div>
  );
}
