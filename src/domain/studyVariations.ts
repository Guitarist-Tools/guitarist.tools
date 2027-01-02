import type { ChordSequence } from './chordSequence';
import { transposeSequence } from './chordTranspose';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import { proposeVoicings } from './sequenceVoicings';
import { studyChords, type StudyTimeline } from './studyTimeline';
import type { HarmonyMaterial, Study } from './studyTypes';

export const DEFAULT_VARIATION_CYCLES = 2;
const MAX_VARIATION_CYCLES = 999;

interface Change {
  at: number;
  row: number;
  hold: boolean;
}

export interface VariationPlan {
  rows: readonly ChordSequence[];
  cycles: number;
  changes: readonly Change[];
}

function isValidVariationCycles(cycles: unknown): cycles is number {
  return typeof cycles === 'number' && Number.isInteger(cycles) && cycles >= 1 && cycles <= MAX_VARIATION_CYCLES;
}

/** Build ordered voicing rows (original followed by distinct proposals) outside the audio scheduler. */
export function buildVariationRows(
  sequence: ChordSequence,
  voicingOptions?: HarmonyMaterial['voicingOptions'],
  frets?: FretCountOption,
  handSpan?: HandSpanCalibration,
): readonly ChordSequence[] | undefined {
  const proposals = proposeVoicings(sequence, voicingOptions, frets, handSpan);
  if (!proposals.length) return;
  return [sequence, ...proposals];
}

/** Construct a variation plan from pre-solved rows and a validated cycle count. */
export function createVariationPlan(
  rows: readonly ChordSequence[] | undefined,
  cycles?: number,
): VariationPlan | undefined {
  if (!rows || rows.length < 2 || !isValidVariationCycles(cycles)) return;
  return {
    rows,
    cycles,
    changes: [{ at: 0, row: 0, hold: false }],
  };
}

/** Solve once per arrangement, outside the audio scheduler. */
export function prepareVariations(
  harmony?: HarmonyMaterial,
  frets?: FretCountOption,
  handSpan?: HandSpanCalibration,
): VariationPlan | undefined {
  if (!harmony || !isValidVariationCycles(harmony.variationCycles)) return;
  const rows = buildVariationRows(harmony.sequence, harmony.voicingOptions, frets, handSpan);
  return createVariationPlan(rows, harmony.variationCycles);
}

/** Return the scheduled variation row index for the given progression cycle. */
export function variationAt(plan: VariationPlan, iteration: number) {
  const { changes, cycles, rows } = plan;
  let i = changes.length - 1;
  while (i > 0 && changes[i]!.at > iteration) i--;
  const { at, row, hold } = changes[i]!;
  return (row + (hold ? 0 : Math.floor((iteration - at) / cycles))) % rows.length;
}

/** Resolve the variation index for `iteration`, falling back to `0` if unplayable at `offset`. */
export function playableVariation(plan: VariationPlan, iteration: number, offset: number): number {
  const candidate = variationAt(plan, iteration);
  if (!candidate || !offset) return candidate;
  const sequence = plan.rows[candidate];
  return sequence && transposeSequence(sequence, offset, 'shape', 24) ? candidate : 0;
}

/** Keep the current listen/echo pair reproducible. A command at the same
 * boundary replaces the pending one without changing scheduled audio. */
export function queueVariation(plan: VariationPlan, action: 'hold' | 'next', through: number, first: number): VariationPlan {
  const last = plan.changes.at(-1)!;
  const at = through + 1;
  const row = action === 'next'
    ? (variationAt(plan, at) + 1) % plan.rows.length
    : last.at === at ? last.row : variationAt(plan, through);
  const next = {
    at,
    row,
    hold: action === 'hold' ? !last.hold : last.hold,
  };
  let i = 0;
  while (i + 1 < plan.changes.length && plan.changes[i + 1]!.at <= first) i++;
  return { ...plan, changes: [...plan.changes.slice(i).filter(change => change.at < at), next] };
}

/** Assign grips by complete harmony cycles. The written sequence may start
 * mid-pass or span several passes. Preserve random melody and pulse timing. */
export function withVariations(study: Study, timeline: StudyTimeline, plan?: VariationPlan): StudyTimeline {
  if (!plan || !timeline.occurrences.length) return timeline;
  const rows = plan.rows.map((sequence, i) => {
    if (!i) return timeline.chords;
    // A shifted open string can make the entire grip unplayable. Only use a
    // row that can be saved intact in the sounding key.
    const shifted = transposeSequence(sequence, timeline.offset, 'shape', 24);
    return shifted && studyChords(study, 0, shifted);
  });
  const occurrences = timeline.occurrences.map(({ index, iteration, bar }) => {
    const requested = variationAt(plan, iteration);
    const variation = rows[requested] ? requested : 0;
    return { index, iteration, bar, variation, chord: rows[variation]![index]! };
  });
  let current = 0;
  const frames = timeline.frames.map(frame => {
    if (frame.occurrence !== undefined) current = frame.occurrence;
    if (!frame.pitches || (study.melody && frame.occurrence === undefined)) return frame;
    const prior = timeline.occurrences[current]!.chord.pitches;
    const { pitches } = occurrences[current]!.chord;
    if (prior === pitches) return frame;
    return { ...frame, pitches: study.melody ? [...pitches, ...frame.pitches.slice(prior.length)] : pitches };
  });
  return { ...timeline, frames, occurrences };
}
