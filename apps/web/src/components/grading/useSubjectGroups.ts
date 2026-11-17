'use client';

import { useEffect, useState } from 'react';
import { fetchSubjectGroups, type SubjectGroupMap } from '@/components/grading/mapeh';

/**
 * The DO 8 weight-family + MAPEH grouping map, fetched once per mount from
 * GET /grading/subject-groups (subject metadata only — students and parents
 * are allowed on that route). Best-effort by contract: a failed fetch returns
 * null and the calling view degrades to flat rows instead of an error screen —
 * the grouping is presentational, so it must never block the grades behind it.
 */
export function useSubjectGroups(enabled = true): SubjectGroupMap | null {
  const [groups, setGroups] = useState<SubjectGroupMap | null>(null);

  useEffect(() => {
    if (!enabled) {
      setGroups(null);
      return;
    }
    let cancelled = false;
    void fetchSubjectGroups().then((map) => {
      if (!cancelled) setGroups(map);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return groups;
}
