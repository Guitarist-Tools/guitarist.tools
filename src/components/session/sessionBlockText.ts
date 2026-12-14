import type { WorkoutBlock } from '../../domain/types';

/** A linked block can store its cues verbatim in the subtitle, including blank lines. */
export function sessionBlockText({ cues, subtitle }: WorkoutBlock) {
  const description = (cues ?? []).join('\n');
  if (subtitle && subtitle.split('\n').filter(Boolean).join('\n') === description) {
    return { description: subtitle, subtitle: undefined };
  }
  return { description, subtitle };
}
