import { WIDGET_BOILERPLATE_DESCRIPTIONS } from '../../domain/routineWidgets';
import type { WorkoutBlock } from '../../domain/types';

const CANONICAL_DEFAULT_CUE = 'Focus on relaxed hands and clean timing.';
const LEGACY_DEFAULT_CUE = 'Maintain relaxed picking hand and clean articulation.';

export function isBoilerplateCueText(text: string | undefined, defaultCueText?: string): boolean {
  const trimmed = text?.trim() ?? '';
  if (!trimmed) return true;
  if (WIDGET_BOILERPLATE_DESCRIPTIONS.has(trimmed)) return true;
  if (trimmed === CANONICAL_DEFAULT_CUE || trimmed === LEGACY_DEFAULT_CUE) return true;
  if (defaultCueText && trimmed === defaultCueText.trim()) return true;
  return false;
}

export function filterBoilerplateSessionBlock(
  block: Pick<WorkoutBlock, 'cues' | 'subtitle'>,
  defaultCueText?: string,
): { cues: string[]; subtitle: string | undefined } {
  const rawCues = (block.cues ?? []).map((line) => line.trim()).filter(Boolean);
  const cues = rawCues.filter((line) => !isBoilerplateCueText(line, defaultCueText));
  const rawSubtitle = isBoilerplateCueText(block.subtitle, defaultCueText)
    ? undefined
    : block.subtitle?.trim();
  const normalizedSubtitle = rawSubtitle
    ?.split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  const duplicatesCues = Boolean(
    normalizedSubtitle &&
      (normalizedSubtitle === rawCues.join('\n') || normalizedSubtitle === cues.join('\n')),
  );
  return { cues, subtitle: duplicatesCues ? undefined : rawSubtitle };
}

/** A linked block can store its cues verbatim in the subtitle, including blank lines. */
export function sessionBlockText({ cues, subtitle }: WorkoutBlock) {
  const description = (cues ?? []).join('\n');
  if (subtitle && subtitle.split('\n').filter(Boolean).join('\n') === description) {
    return { description: subtitle, subtitle: undefined };
  }
  return { description, subtitle };
}
