import type { TabBar, TabColumn, TabNote } from './tabModel';
import { createEmptyBar, reindexBars, type TabSelectionRange } from './tabBuilder';

export interface BarValidationResult {
  readonly barIndex: number;
  readonly isValid: boolean;
  readonly usedFraction: number;
  readonly usedBeats: number;
  readonly capacityBeats: number;
  readonly badgeLabel: string | null;
  readonly message: string | null;
}

export type TabScoreIssueSeverity = 'error' | 'warning';

export type TabScoreIssueCode =
  | 'bar-overfilled'
  | 'barline-overflow'
  | 'bar-underfilled'
  | 'note-overlap'
  | 'dangling-tie'
  | 'invalid-hammer-on'
  | 'invalid-pull-off'
  | 'dangling-legato'
  | 'unmatched-repeat'
  | 'invalid-volta'
  | 'invalid-roadmap'
  | 'impossible-fret-span'
  | 'fret-out-of-range'
  | 'track-bar-count-mismatch';

export interface TabScoreIssue {
  readonly id: string;
  readonly code: TabScoreIssueCode;
  readonly severity: TabScoreIssueSeverity;
  readonly barIndex: number;
  readonly stepInBar?: number;
  readonly stringIndex?: number;
  readonly message: string;
  readonly fixable: boolean;
  readonly fixLabel?: string;
}

export interface TabScoreValidationReport {
  readonly issues: readonly TabScoreIssue[];
  readonly errorCount: number;
  readonly warningCount: number;
  /** Number of issues eligible for Fix All Safe. */
  readonly fixableCount: number;
  readonly byBar: ReadonlyMap<number, readonly TabScoreIssue[]>;
}

function formatBeatsCompact(beats: number): string {
  const rounded = Math.round(beats * 4) / 4;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

function getRestDurationSteps(column: TabColumn): number {
  const duration = column.restDurationSteps ?? 0;
  return Number.isInteger(duration) && duration > 0 ? duration : 0;
}

function analyzeBarRhythm(bar: TabBar) {
  const capacitySteps = Math.max(1, bar.stepsPerBar || bar.columns.length || 8);
  const events = bar.columns.flatMap((column) => {
    const restDuration = getRestDurationSteps(column);
    if (!restDuration && column.notes.length === 0) return [];
    const noteDurations = column.notes
      .map((note) => Math.max(1, note.durationSteps ?? 1))
      .filter(Number.isFinite);
    const noteDurationFallback = column.notes.length ? 1 : 0;
    return [{
      start: column.stepInBar,
      shortestNote: noteDurations.length ? Math.min(...noteDurations) : noteDurationFallback,
      longestNote: Math.max(noteDurationFallback, ...noteDurations),
      restDuration,
    }];
  });
  events.sort((a, b) => a.start - b.start);

  const hasRests = events.some((event) => event.restDuration > 0);
  let legacyNoteSteps = 0;
  let coveredSteps = 0;
  let lastEventEnd = 0;
  let overflow: { step: number; kind: 'note' | 'rest' } | null = null;
  for (const event of events) {
    const end = event.start + Math.max(event.longestNote, event.restDuration);
    coveredSteps += Math.max(0, end - Math.max(event.start, lastEventEnd));
    lastEventEnd = Math.max(lastEventEnd, end);
    legacyNoteSteps += event.shortestNote;

    const checkedEnd = hasRests ? end : event.start + event.shortestNote;
    if (!overflow && checkedEnd > capacitySteps) {
      overflow = {
        step: event.start + 1,
        kind: event.restDuration > event.longestNote ? 'rest' : 'note',
      };
    }
  }

  return {
    capacitySteps,
    hasRests,
    coveredSteps,
    lastEventEnd,
    overflow,
    // Preserve the duration check for legacy bars. Explicit rests use actual timed coverage.
    usedSteps: hasRests ? coveredSteps : legacyNoteSteps,
  };
}

function canFillTrailingRest(bar: TabBar, rhythm: ReturnType<typeof analyzeBarRhythm>): boolean {
  const { capacitySteps, coveredSteps, lastEventEnd, usedSteps } = rhythm;
  return (
    !bar.freeTime &&
    !bar.anacrusis &&
    lastEventEnd > 0 &&
    lastEventEnd < capacitySteps &&
    usedSteps <= capacitySteps &&
    coveredSteps === lastEventEnd &&
    bar.columns[lastEventEnd]?.stepInBar === lastEventEnd
  );
}

const VALID_REST_SIXTEENTHS = [24, 16, 12, 8, 6, 4, 3, 2, 1.5, 1, 0.75, 0.5] as const;

function isMusicalRestSteps(stepCount: number, sixteenthsPerStep: number): boolean {
  const sixteenths = stepCount * sixteenthsPerStep;
  return VALID_REST_SIXTEENTHS.some((valid) => Math.abs(valid - sixteenths) < 1e-6);
}

/** Decomposes a trailing gap into standard musical rest durations aligned to beat boundaries. */
function splitTrailingRestSteps(
  startStep: number,
  capacitySteps: number,
  bar: TabBar,
): Array<{ step: number; durationSteps: number }> {
  const beats = Math.max(1, bar.beats ?? 4);
  const beatType = bar.beatType ?? 4;
  const totalSixteenths = (beats * 16) / beatType;
  const sixteenthsPerStep = totalSixteenths / Math.max(1, capacitySteps);
  const stepsPerBeat = capacitySteps / beats;

  const chunks: Array<{ step: number; durationSteps: number }> = [];
  let cursor = startStep;

  while (cursor < capacitySteps) {
    const remaining = capacitySteps - cursor;
    // If off a beat boundary, finish the current beat first when that slice is a clean musical rest.
    const beatOffset = Number.isInteger(stepsPerBeat) && stepsPerBeat > 1 ? cursor % stepsPerBeat : 0;
    const toNextBeat = beatOffset > 0 ? stepsPerBeat - beatOffset : 0;
    if (
      toNextBeat > 0 &&
      toNextBeat < remaining &&
      isMusicalRestSteps(toNextBeat, sixteenthsPerStep)
    ) {
      chunks.push({ step: cursor, durationSteps: toNextBeat });
      cursor += toNextBeat;
      continue;
    }

    let chosen = 0;
    for (const validSixteenths of VALID_REST_SIXTEENTHS) {
      const candidateSteps = validSixteenths / sixteenthsPerStep;
      const rounded = Math.round(candidateSteps);
      if (
        rounded >= 1 &&
        rounded <= remaining &&
        Math.abs(candidateSteps - rounded) < 1e-6
      ) {
        chosen = rounded;
        break;
      }
    }
    const dur = chosen > 0 ? chosen : 1;
    chunks.push({ step: cursor, durationSteps: dur });
    cursor += dur;
  }

  return chunks;
}

function fillTrailingRest(bar: TabBar): TabBar {
  const rhythm = analyzeBarRhythm(bar);
  if (!canFillTrailingRest(bar, rhythm)) return bar;
  const { capacitySteps, lastEventEnd } = rhythm;
  const chunks = splitTrailingRestSteps(lastEventEnd, capacitySteps, bar);
  const columns = [...bar.columns];
  for (const chunk of chunks) {
    if (columns[chunk.step]?.stepInBar !== chunk.step) continue;
    columns[chunk.step] = { ...columns[chunk.step]!, restDurationSteps: chunk.durationSteps };
  }
  return { ...bar, columns };
}

function validateBarRhythm(bar: TabBar, rhythm: ReturnType<typeof analyzeBarRhythm>): BarValidationResult {
  const { capacitySteps, hasRests, overflow, usedSteps } = rhythm;
  const capacityBeats = Math.max(1, bar.beats ?? 4);
  const beatType = bar.beatType ?? 4;
  const stepsPerBeat = capacitySteps / capacityBeats;

  if (bar.freeTime) {
    return {
      barIndex: bar.index,
      isValid: true,
      usedFraction: 0,
      usedBeats: 0,
      capacityBeats,
      badgeLabel: null,
      message: null,
    };
  }

  const usedFraction = usedSteps / capacitySteps;
  const usedBeats = usedSteps / stepsPerBeat;
  const sumOverflow = usedSteps > capacitySteps;

  const barNum = bar.barNumber ?? bar.index + 1;
  if (sumOverflow) {
    const usedText = formatBeatsCompact(usedBeats);
    return {
      barIndex: bar.index,
      isValid: false,
      usedFraction,
      usedBeats,
      capacityBeats,
      badgeLabel: `${usedText}/${capacityBeats}`,
      message: `Bar ${barNum} exceeds ${capacityBeats}/${beatType} (${usedText}/${capacityBeats} beats — shorten ${hasRests ? 'note or rest' : 'note'} durations)`,
    };
  }

  if (overflow) {
    return {
      barIndex: bar.index,
      isValid: false,
      usedFraction,
      usedBeats,
      capacityBeats,
      badgeLabel: `>${capacityBeats}/${beatType}`,
      message: `Bar ${barNum} ${overflow.kind} at step ${overflow.step} extends past the end of the ${capacityBeats}/${beatType} measure`,
    };
  }

  return {
    barIndex: bar.index,
    isValid: true,
    usedFraction,
    usedBeats,
    capacityBeats,
    badgeLabel: null,
    message: null,
  };
}

/** Checks rhythmic coverage and barline overflow in metered bars. */
export function validateTabBar(bar: TabBar): BarValidationResult {
  return validateBarRhythm(bar, analyzeBarRhythm(bar));
}

/** Validates every measure in a tab sheet and returns a barIndex-indexed map plus invalid count. */
export function validateTabBars(bars: readonly TabBar[]): {
  readonly byIndex: readonly BarValidationResult[];
  readonly invalidBars: readonly BarValidationResult[];
} {
  const byIndex = bars.map((bar) => validateTabBar(bar));
  const invalidBars = byIndex.filter((res) => !res.isValid);
  return { byIndex, invalidBars };
}

/** Finds the immediately preceding note on `stringIndex` before `(barIndex, stepInBar)`. */
function findPreviousNoteOnString(
  bars: readonly TabBar[],
  barIndex: number,
  stepInBar: number,
  stringIndex: number,
): TabNote | null {
  for (let b = barIndex; b >= Math.max(0, barIndex - 1); b -= 1) {
    const bar = bars[b];
    if (!bar) continue;
    const startStep = b === barIndex ? stepInBar - 1 : bar.columns.length - 1;
    for (let s = startStep; s >= 0; s -= 1) {
      const col = bar.columns[s];
      if (!col) continue;
      const match = col.notes.find((n) => n.stringIndex === stringIndex);
      if (match) return match;
    }
  }
  return null;
}

/** Finds the immediately following note on `stringIndex` after `(barIndex, stepInBar)`. */
function findNextNoteOnString(
  bars: readonly TabBar[],
  barIndex: number,
  stepInBar: number,
  stringIndex: number,
): { barIndex: number; stepInBar: number; note: TabNote } | null {
  for (let b = barIndex; b <= Math.min(bars.length - 1, barIndex + 1); b += 1) {
    const bar = bars[b];
    if (!bar) continue;
    const startStep = b === barIndex ? stepInBar + 1 : 0;
    for (let s = startStep; s < bar.columns.length; s += 1) {
      const col = bar.columns[s];
      if (!col) continue;
      const match = col.notes.find((n) => n.stringIndex === stringIndex);
      if (match) return { barIndex: b, stepInBar: s, note: match };
    }
  }
  return null;
}

/**
 * Comprehensive Guitar Pro 8 score validation (`F4` — Check Score / Bar Durations):
 * validates rhythm capacity, overlaps, articulation integrity (ties, H/P), repeats,
 * volta brackets, roadmaps (Segno/Coda/D.S./D.C.), fret playability, and multi-track bar counts.
 */
export function validateTabScore(
  bars: readonly TabBar[],
  opts?: {
    readonly tracks?: readonly { readonly name: string; readonly bars: readonly TabBar[] }[];
    readonly checkPlayability?: boolean;
  },
): TabScoreValidationReport {
  const issues: TabScoreIssue[] = [];
  const checkPlayability = opts?.checkPlayability ?? true;

  let openRepeatBar: number | null = null;
  let seenVolta1 = false;
  const hasSegno = bars.some((b) => b.roadmap === 'segno');
  const hasCoda = bars.some((b) => b.roadmap === 'coda');

  for (let bIdx = 0; bIdx < bars.length; bIdx += 1) {
    const bar = bars[bIdx]!;
    const barNum = bar.barNumber ?? bIdx + 1;
    const rhythm = analyzeBarRhythm(bar);
    const { capacitySteps, coveredSteps, hasRests, lastEventEnd } = rhythm;
    const capacityBeats = Math.max(1, bar.beats ?? 4);
    const beatType = bar.beatType ?? 4;

    // 1. Rhythmic bar capacity check
    const basic = validateBarRhythm(bar, rhythm);
    if (!basic.isValid && basic.message) {
      const isSumOverflow = basic.usedFraction > 1;
      issues.push({
        id: `bar-${bIdx}-${isSumOverflow ? 'overfilled' : 'overflow'}`,
        code: isSumOverflow ? 'bar-overfilled' : 'barline-overflow',
        severity: 'error',
        barIndex: bIdx,
        message: basic.message,
        fixable: true,
        fixLabel: 'Trim durations',
      });
    }

    // 2. Explicit rests participate in coverage. Legacy bars retain the underfill heuristic.
    const underfilled = hasRests
      ? coveredSteps < capacitySteps
      : lastEventEnd < capacitySteps && basic.usedFraction < 0.75;
    if (
      !bar.freeTime &&
      !bar.anacrusis &&
      bIdx < bars.length - 1 &&
      lastEventEnd > 0 &&
      basic.isValid &&
      underfilled
    ) {
      const canFill = canFillTrailingRest(bar, rhythm);
      issues.push({
        id: `bar-${bIdx}-underfilled`,
        code: 'bar-underfilled',
        severity: 'warning',
        barIndex: bIdx,
        message: `Bar ${barNum} is incomplete (${formatBeatsCompact(basic.usedBeats)}/${capacityBeats} beats in ${capacityBeats}/${beatType}) — mark as Pickup/Anacrusis or fill remaining beats`,
        fixable: canFill,
        ...(canFill ? { fixLabel: 'Fill with rests' } : {}),
      });
    }

    // 3. Per-column note overlaps, articulation integrity, fret range & chord span
    for (let sIdx = 0; sIdx < bar.columns.length; sIdx += 1) {
      const col = bar.columns[sIdx]!;
      if (col.notes.length === 0) continue;

      // Chord fret-span playability check
      if (checkPlayability && col.notes.length >= 2) {
        const fretted = col.notes.filter((n) => n.fret > 0 && !n.ghost && !n.dead);
        if (fretted.length >= 2) {
          const frets = fretted.map((n) => n.fret);
          const minFret = Math.min(...frets);
          const maxFret = Math.max(...frets);
          const span = maxFret - minFret;
          const maxAllowedSpan = minFret <= 7 ? 5 : 6;
          if (span > maxAllowedSpan) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-span`,
              code: 'impossible-fret-span',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: fretted[0]!.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: ${span}-fret stretch (frets ${minFret}–${maxFret}) may be unplayable`,
              fixable: false,
            });
          } else {
            const uniqueFretsAboveBarre = new Set(frets.filter((f) => f > minFret));
            const countAtMinFret = frets.filter((f) => f === minFret).length;
            const fingersNeeded = (countAtMinFret >= 2 ? 1 : countAtMinFret) +
              frets.filter((f) => f > minFret).length;
            if (fingersNeeded > 4 && uniqueFretsAboveBarre.size >= 3) {
              issues.push({
                id: `bar-${bIdx}-s${sIdx}-fingers`,
                code: 'impossible-fret-span',
                severity: 'warning',
                barIndex: bIdx,
                stepInBar: sIdx,
                stringIndex: fretted[0]!.stringIndex,
                message: `Bar ${barNum}, step ${sIdx + 1}: chord requires ${fingersNeeded} left-hand fingers`,
                fixable: false,
              });
            }
          }
        }
      }

      for (const note of col.notes) {
        // Out-of-range fret check
        if (note.fret < 0 || note.fret > 24) {
          issues.push({
            id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-fret`,
            code: 'fret-out-of-range',
            severity: 'error',
            barIndex: bIdx,
            stepInBar: sIdx,
            stringIndex: note.stringIndex,
            message: `Bar ${barNum}, step ${sIdx + 1}: fret ${note.fret} is outside standard 0–24 fretboard range`,
            fixable: true,
            fixLabel: 'Clamp fret',
          });
        }

        // Same-string duration overlap check within the bar
        const nextInBar = findNextNoteOnString([bar], 0, sIdx, note.stringIndex);
        const dur = Math.max(1, note.durationSteps ?? 1);
        if (nextInBar && sIdx + dur > nextInBar.stepInBar) {
          issues.push({
            id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-overlap`,
            code: 'note-overlap',
            severity: 'warning',
            barIndex: bIdx,
            stepInBar: sIdx,
            stringIndex: note.stringIndex,
            message: `Bar ${barNum}, step ${sIdx + 1}: note on string ${note.stringIndex + 1} overlaps the next onset at step ${nextInBar.stepInBar + 1}`,
            fixable: true,
            fixLabel: 'Trim overlap',
          });
        }

        // Dangling tie check
        if (note.tied) {
          const prev = findPreviousNoteOnString(bars, bIdx, sIdx, note.stringIndex);
          if (!prev || prev.fret !== note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-tie`,
              code: 'dangling-tie',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: tied fret ${note.fret} has no matching preceding note on string ${note.stringIndex + 1}`,
              fixable: true,
              fixLabel: 'Clear tie',
            });
          }
        }

        // Hammer-on / Pull-off directional check
        if (note.technique === 'h' || note.technique === 'p') {
          const next = findNextNoteOnString(bars, bIdx, sIdx, note.stringIndex);
          if (!next) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-legato`,
              code: 'dangling-legato',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: ${note.technique === 'h' ? 'hammer-on' : 'pull-off'} has no target note on string ${note.stringIndex + 1}`,
              fixable: true,
              fixLabel: 'Clear H/P',
            });
          } else if (note.technique === 'h' && next.note.fret <= note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-bad-h`,
              code: 'invalid-hammer-on',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: hammer-on from fret ${note.fret} to ${next.note.fret} should ascend${next.note.fret < note.fret ? ' (use Pull-Off)' : ''}`,
              fixable: true,
              fixLabel: next.note.fret < note.fret ? 'Flip to P' : 'Clear H',
            });
          } else if (note.technique === 'p' && next.note.fret >= note.fret) {
            issues.push({
              id: `bar-${bIdx}-s${sIdx}-str${note.stringIndex}-bad-p`,
              code: 'invalid-pull-off',
              severity: 'warning',
              barIndex: bIdx,
              stepInBar: sIdx,
              stringIndex: note.stringIndex,
              message: `Bar ${barNum}, step ${sIdx + 1}: pull-off from fret ${note.fret} to ${next.note.fret} should descend${next.note.fret > note.fret ? ' (use Hammer-On)' : ''}`,
              fixable: true,
              fixLabel: next.note.fret > note.fret ? 'Flip to H' : 'Clear P',
            });
          }
        }
      }
    }

    // 4. Repeat pairing & volta ordering
    if (bar.repeatStart) {
      if (openRepeatBar !== null) {
        issues.push({
          id: `bar-${bIdx}-nested-repeat`,
          code: 'unmatched-repeat',
          severity: 'error',
          barIndex: bIdx,
          message: `Bar ${barNum}: nested repeat start while bar ${openRepeatBar + 1} repeat is still open`,
          fixable: false,
        });
      }
      openRepeatBar = bIdx;
      seenVolta1 = false;
    }
    if (bar.volta === 1) {
      seenVolta1 = true;
    } else if (bar.volta && bar.volta >= 2 && !seenVolta1) {
      issues.push({
        id: `bar-${bIdx}-volta`,
        code: 'invalid-volta',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: ${bar.volta}. ending has no preceding 1. ending`,
        fixable: false,
      });
    }
    if (bar.repeatEnd && bar.repeatEnd >= 2) {
      if (openRepeatBar !== null) {
        openRepeatBar = null;
      }
    }

    // 5. Musical roadmap integrity (Segno / Coda / D.S. / D.C.)
    if ((bar.roadmap === 'ds-al-coda' || bar.roadmap === 'ds-al-fine') && !hasSegno) {
      issues.push({
        id: `bar-${bIdx}-roadmap-segno`,
        code: 'invalid-roadmap',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: "${bar.roadmap.toUpperCase()}" requires a Segno (𝄋) marker earlier in the score`,
        fixable: false,
      });
    }
    if ((bar.roadmap === 'ds-al-coda' || bar.roadmap === 'dc-al-coda') && !hasCoda) {
      issues.push({
        id: `bar-${bIdx}-roadmap-coda`,
        code: 'invalid-roadmap',
        severity: 'error',
        barIndex: bIdx,
        message: `Bar ${barNum}: "${bar.roadmap.toUpperCase()}" requires a Coda (⊕) marker in the score`,
        fixable: false,
      });
    }
  }

  if (openRepeatBar !== null) {
    issues.push({
      id: `bar-${openRepeatBar}-unclosed-repeat`,
      code: 'unmatched-repeat',
      severity: 'error',
      barIndex: openRepeatBar,
      message: `Bar ${openRepeatBar + 1}: repeat start "|:" has no matching repeat end ":|"`,
      fixable: false,
    });
  }

  // 6. Multi-track bar count synchronization check
  if (opts?.tracks && opts.tracks.length > 1) {
    const expectedLen = bars.length;
    for (const track of opts.tracks) {
      if (track.bars.length !== expectedLen) {
        issues.push({
          id: `track-${track.name}-bar-count`,
          code: 'track-bar-count-mismatch',
          severity: 'warning',
          barIndex: Math.min(expectedLen - 1, Math.max(0, track.bars.length - 1)),
          message: `Track "${track.name}" has ${track.bars.length} bars (active track has ${expectedLen})`,
          fixable: false,
        });
      }
    }
  }

  const byBar = new Map<number, TabScoreIssue[]>();
  let errorCount = 0;
  let warningCount = 0;
  let fixableCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount += 1;
    else warningCount += 1;
    if (issue.fixable) fixableCount += 1;
    const list = byBar.get(issue.barIndex);
    if (list) list.push(issue);
    else byBar.set(issue.barIndex, [issue]);
  }

  return { issues, errorCount, warningCount, fixableCount, byBar };
}

/**
 * Trims overflowing and overlapping note durations inside a single bar (or all bars)
 * so every note fits cleanly before the next onset on the same string and before the barline.
 */
export function fixBarOverlapsAndOverflows(
  bars: readonly TabBar[],
  targetBarIndex?: number,
): TabBar[] {
  return bars.map((bar, bIdx) => {
    if (targetBarIndex !== undefined && bIdx !== targetBarIndex) return bar;
    const capacity = Math.max(1, bar.stepsPerBar || bar.columns.length);

    // Collect non-empty column indices to ensure column minimum durations don't exceed bar capacity
    const occupiedSteps: number[] = [];
    for (let s = 0; s < bar.columns.length; s += 1) {
      if ((bar.columns[s]?.notes.length ?? 0) > 0) occupiedSteps.push(s);
    }

    const nextColumns = bar.columns.map((col, sIdx) => {
      const restDuration = getRestDurationSteps(col);
      const clampedRest = Math.min(restDuration, Math.max(0, capacity - col.stepInBar));
      const nextColumn = clampedRest < restDuration
        ? { ...col, restDurationSteps: clampedRest || undefined }
        : col;
      if (col.notes.length === 0) return nextColumn;
      const nextOccupiedIdx = occupiedSteps.find((idx) => idx > sIdx);
      const maxColDur = (nextOccupiedIdx !== undefined ? nextOccupiedIdx : capacity) - sIdx;

      const nextNotes = col.notes.map((note) => {
        const nextSameString = findNextNoteOnString([bar], 0, sIdx, note.stringIndex);
        const maxSameStringDur = (nextSameString ? nextSameString.stepInBar : capacity) - sIdx;
        const limit = Math.max(1, Math.min(maxSameStringDur, maxColDur));
        const curDur = Math.max(1, note.durationSteps ?? 1);
        return curDur > limit ? { ...note, durationSteps: limit } : note;
      });
      return { ...nextColumn, notes: nextNotes };
    });

    return { ...bar, columns: nextColumns };
  });
}

/**
 * Guitar Pro 8 "Complete/Reduce Bars with Rests":
 * trims rhythmic overflows/overlaps and normalizes every bar's column array to exact `stepsPerBar`.
 */
export function completeAndReduceBars(bars: readonly TabBar[]): TabBar[] {
  const trimmed = fixBarOverlapsAndOverflows(bars);
  return reindexBars(
    trimmed.map((bar, bIdx) => {
      const targetSteps = Math.max(4, bar.stepsPerBar || 16);
      const cols: TabColumn[] = Array.from({ length: targetSteps }, (_, s) => {
        const existing = bar.columns[s];
        if (existing) {
          return {
            ...existing,
            notes: existing.notes.map((n) => ({
              ...n,
              durationSteps: Math.max(1, Math.min(targetSteps - s, n.durationSteps ?? 1)),
            })),
          };
        }
        return {
          id: `b${bIdx}-s${s}`,
          barIndex: bIdx,
          stepInBar: s,
          notes: [],
          isPalmMuted: false,
        };
      });
      return { ...bar, stepsPerBar: targetSteps, columns: cols };
    }),
  );
}

/**
 * Guitar Pro 8 "Bar Arranger":
 * packs and reflows note and rest events sequentially across barlines according to each bar's capacity,
 * creating extra bars if needed and trimming empty trailing overflow.
 */
export function arrangeBarsToTimeSignature(
  bars: readonly TabBar[],
  range?: TabSelectionRange | null,
): TabBar[] {
  if (bars.length === 0) return [];
  const startBar = range ? Math.max(0, range.startBar) : 0;
  const endBar = range ? Math.min(bars.length - 1, range.endBar) : bars.length - 1;
  const refBar = bars[startBar]!;
  const targetSteps = Math.max(4, refBar.stepsPerBar || 16);
  const targetBeats = refBar.beats ?? 4;

  // Flatten the timed columns in [startBar..endBar] into sequential events.
  const events: { col: TabColumn; durSteps: number }[] = [];
  for (let b = startBar; b <= endBar; b += 1) {
    const bar = bars[b]!;
    const scale = targetSteps / Math.max(1, bar.stepsPerBar || targetSteps);
    for (const col of bar.columns) {
      const restDuration = getRestDurationSteps(col);
      if (col.notes.length === 0 && restDuration === 0) continue;
      const minDur = col.notes.length
        ? Math.min(...col.notes.map((n) => Math.max(1, n.durationSteps ?? 1)))
        : restDuration;
      const scaledDur = Math.max(1, Math.round(minDur * scale));
      events.push({
        col: {
          ...col,
          notes: col.notes.map((n) => ({
            ...n,
            durationSteps: Math.max(1, Math.round((n.durationSteps ?? 1) * scale)),
          })),
          ...(restDuration ? { restDurationSteps: Math.max(1, Math.round(restDuration * scale)) } : {}),
        },
        durSteps: scaledDur,
      });
    }
  }

  if (events.length === 0) return [...bars];

  const arranged: TabBar[] = [];
  let cursorBar = createEmptyBar(0, targetBeats, targetSteps, {
    section: refBar.section,
    bpm: refBar.bpm,
  });
  if (refBar.beatType) cursorBar.beatType = refBar.beatType;
  let cursorStep = 0;

  for (const ev of events) {
    const stepDur = Math.min(targetSteps, ev.durSteps);
    if (cursorStep + stepDur > targetSteps && cursorStep > 0) {
      arranged.push(cursorBar);
      cursorBar = createEmptyBar(arranged.length, targetBeats, targetSteps);
      if (refBar.beatType) cursorBar.beatType = refBar.beatType;
      cursorStep = 0;
    }
    const clampedDur = Math.min(targetSteps - cursorStep, stepDur);
    const restDuration = getRestDurationSteps(ev.col);
    cursorBar.columns[cursorStep] = {
      ...ev.col,
      id: `b${arranged.length}-s${cursorStep}`,
      barIndex: arranged.length,
      stepInBar: cursorStep,
      notes: ev.col.notes.map((n) => ({
        ...n,
        durationSteps: Math.min(targetSteps - cursorStep, n.durationSteps ?? clampedDur),
      })),
      ...(restDuration ? { restDurationSteps: Math.min(targetSteps - cursorStep, restDuration) } : {}),
    };
    cursorStep += clampedDur;
    if (cursorStep >= targetSteps) {
      arranged.push(cursorBar);
      cursorBar = createEmptyBar(arranged.length, targetBeats, targetSteps);
      if (refBar.beatType) cursorBar.beatType = refBar.beatType;
      cursorStep = 0;
    }
  }
  if (cursorStep > 0 || arranged.length === 0) {
    arranged.push(cursorBar);
  }

  const next = [...bars.slice(0, startBar), ...arranged, ...bars.slice(endBar + 1)];
  return reindexBars(next);
}

/** Auto-fixes inverted hammer-ons/pull-offs, dangling ties/legato, and out-of-range frets. */
export function autoFixArticulations(bars: readonly TabBar[]): TabBar[] {
  return bars.map((bar, bIdx) => ({
    ...bar,
    columns: bar.columns.map((col, sIdx) => {
      if (col.notes.length === 0) return col;
      const nextNotes = col.notes.map((note) => {
        let updated = note;
        if (updated.fret < 0 || updated.fret > 24) {
          updated = { ...updated, fret: Math.max(0, Math.min(24, Math.round(updated.fret))) };
        }
        if (updated.tied) {
          const prev = findPreviousNoteOnString(bars, bIdx, sIdx, updated.stringIndex);
          if (!prev || prev.fret !== updated.fret) {
            updated = { ...updated, tied: undefined };
          }
        }
        if (updated.technique === 'h' || updated.technique === 'p') {
          const next = findNextNoteOnString(bars, bIdx, sIdx, updated.stringIndex);
          if (!next || next.note.fret === updated.fret) {
            updated = { ...updated, technique: undefined };
          } else if (updated.technique === 'h' && next.note.fret < updated.fret) {
            updated = { ...updated, technique: 'p' };
          } else if (updated.technique === 'p' && next.note.fret > updated.fret) {
            updated = { ...updated, technique: 'h' };
          }
        }
        return updated;
      });
      return {
        ...col,
        notes: nextNotes,
        isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
      };
    }),
  }));
}

/** Applies the safe deterministic repair for a single `TabScoreIssue`. */
export function fixSingleIssue(bars: readonly TabBar[], issue: TabScoreIssue): TabBar[] {
  switch (issue.code) {
    case 'bar-underfilled':
      return bars.map((bar, barIndex) => (
        barIndex === issue.barIndex && barIndex < bars.length - 1 ? fillTrailingRest(bar) : bar
      ));
    case 'bar-overfilled':
    case 'barline-overflow':
    case 'note-overlap':
      return fixBarOverlapsAndOverflows(bars, issue.barIndex);
    case 'dangling-tie':
    case 'invalid-hammer-on':
    case 'invalid-pull-off':
    case 'dangling-legato':
    case 'fret-out-of-range':
      return bars.map((bar, bIdx) => {
        if (bIdx !== issue.barIndex) return bar;
        return {
          ...bar,
          columns: bar.columns.map((col, sIdx) => {
            if (issue.stepInBar !== undefined && sIdx !== issue.stepInBar) return col;
            const nextNotes = col.notes.map((note) => {
              if (issue.stringIndex !== undefined && note.stringIndex !== issue.stringIndex) {
                return note;
              }
              if (issue.code === 'fret-out-of-range') {
                return { ...note, fret: Math.max(0, Math.min(24, Math.round(note.fret))) };
              }
              if (issue.code === 'dangling-tie') {
                return { ...note, tied: undefined };
              }
              if (issue.code === 'dangling-legato') {
                return { ...note, technique: undefined };
              }
              const next = findNextNoteOnString(bars, bIdx, sIdx, note.stringIndex);
              if (issue.code === 'invalid-hammer-on') {
                const nextTech: TabNote['technique'] = next && next.note.fret < note.fret ? 'p' : undefined;
                return { ...note, technique: nextTech };
              }
              if (issue.code === 'invalid-pull-off') {
                const nextTech: TabNote['technique'] = next && next.note.fret > note.fret ? 'h' : undefined;
                return { ...note, technique: nextTech };
              }
              return note;
            });
            return { ...col, notes: nextNotes };
          }),
        };
      });
    default:
      return [...bars];
  }
}

/** Applies score repairs, including rests for trailing gaps eligible for a safe fill. */
export function fixAllSafeIssues(bars: readonly TabBar[]): TabBar[] {
  const { issues, fixableCount } = validateTabScore(bars);
  if (fixableCount === 0) return [...bars];

  const restBars = new Set<number>();
  const rhythmRepairBars = new Set<number>();
  let needsArticulationRepair = false;

  for (const issue of issues) {
    if (!issue.fixable) continue;
    if (issue.code === 'bar-underfilled') {
      restBars.add(issue.barIndex);
    } else if (
      issue.code === 'bar-overfilled' ||
      issue.code === 'barline-overflow' ||
      issue.code === 'note-overlap'
    ) {
      rhythmRepairBars.add(issue.barIndex);
    } else {
      needsArticulationRepair = true;
    }
  }

  let repaired: TabBar[] = [...bars];
  for (const barIndex of rhythmRepairBars) {
    repaired = fixBarOverlapsAndOverflows(repaired, barIndex);
  }
  if (restBars.size > 0) {
    repaired = repaired.map((bar, index) => (restBars.has(index) ? fillTrailingRest(bar) : bar));
  }
  if (needsArticulationRepair) {
    repaired = autoFixArticulations(repaired);
  }
  return repaired;
}
