import type { BendStyle, HarmonicKind, TabBar, TabColumn, TabNote } from './tabModel';
import { clearOverlappingRests } from './tabBars';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getStringOpenMidi,
  type GuitarTuningConfig,
} from './tuning';
import {
  chordEntryRhythm,
  createEmptyBar,
  durationIdToSteps,
  isStepInSelection,
  reindexBars,
  type NoteDurationId,
  type TabCursor,
  type TabSelectionRange,
} from './tabBuilder';

export interface CopiedNoteStep {
  readonly offsetSteps: number;
  readonly notes: readonly TabNote[];
  readonly restDurationSteps?: number;
  readonly isPalmMuted?: boolean;
}

export interface TabNoteClipboard {
  readonly steps: readonly CopiedNoteStep[];
  readonly spanSteps: number;
}

function mapTargetNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  transform: (note: TabNote, bar: TabBar, col: TabColumn) => TabNote,
): TabBar[] {
  return bars.map((bar, bIdx) => {
    const touchesBar = selection
      ? bIdx >= selection.startBar && bIdx <= selection.endBar
      : bIdx === cursor.barIndex;
    if (!touchesBar) return bar;

    return {
      ...bar,
      columns: bar.columns.map((col, sIdx) => {
        if (col.notes.length === 0) return col;
        const inTarget = selection
          ? isStepInSelection(bIdx, sIdx, selection)
          : sIdx === cursor.stepInBar;
        if (!inTarget) return col;

        return {
          ...col,
          notes: col.notes.map((n) =>
            selection || n.stringIndex === cursor.stringIndex ? transform(n, bar, col) : n,
          ),
        };
      }),
    };
  });
}

/** Toggles dotted duration (`1.5×`) at cursor or across a selection range, updating `durationSteps` cleanly. */
export function toggleDottedNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  let anyDotted = false;
  for (let b = 0; b < bars.length; b += 1) {
    for (let s = 0; s < bars[b]!.columns.length; s += 1) {
      const inTarget = selection
        ? isStepInSelection(b, s, selection)
        : b === cursor.barIndex && s === cursor.stepInBar;
      if (!inTarget) continue;
      if (bars[b]!.columns[s]!.notes.some((n) => n.dotted)) {
        anyDotted = true;
      }
    }
  }
  const nextDotted = !anyDotted;
  const updated = mapTargetNotes(bars, cursor, selection, (note, bar) => {
    const curSteps = Math.max(1, note.durationSteps ?? 2);
    const nextSteps = nextDotted
      ? Math.min(bar.stepsPerBar, Math.max(curSteps + 1, Math.round(curSteps * 1.5)))
      : Math.max(1, Math.round(curSteps / 1.5));
    return {
      ...note,
      dotted: nextDotted || undefined,
      durationSteps: nextSteps,
    };
  });
  if (!nextDotted) return updated;

  return updated.map((bar, bIdx) => {
    const touchesBar = selection
      ? bIdx >= selection.startBar && bIdx <= selection.endBar
      : bIdx === cursor.barIndex;
    if (!touchesBar) return bar;
    let columns = bar.columns;
    for (let sIdx = 0; sIdx < columns.length; sIdx += 1) {
      const inTarget = selection
        ? isStepInSelection(bIdx, sIdx, selection)
        : sIdx === cursor.stepInBar;
      if (!inTarget) continue;
      const targetNotes = columns[sIdx]!.notes.filter((n) => selection || n.stringIndex === cursor.stringIndex);
      if (targetNotes.length === 0) continue;
      const maxNextSteps = Math.max(...targetNotes.map((n) => n.durationSteps ?? 1));
      columns = clearOverlappingRests(columns, bar, sIdx, Math.min(bar.stepsPerBar, sIdx + maxNextSteps));
    }
    return columns === bar.columns ? bar : { ...bar, columns };
  });
}

/** Toggles triplet subdivision (`3`) at cursor or across a selection range. */
export function toggleTripletNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  let anyTriplet = false;
  for (let b = 0; b < bars.length; b += 1) {
    for (let s = 0; s < bars[b]!.columns.length; s += 1) {
      const inTarget = selection
        ? isStepInSelection(b, s, selection)
        : b === cursor.barIndex && s === cursor.stepInBar;
      if (!inTarget) continue;
      if (bars[b]!.columns[s]!.notes.some((n) => n.tuplet === 3)) {
        anyTriplet = true;
      }
    }
  }
  const nextTuplet = anyTriplet ? undefined : (3 as const);
  return mapTargetNotes(bars, cursor, selection, (note) => ({
    ...note,
    tuplet: nextTuplet,
  }));
}

/** Places or toggles a percussive dead/muted note (`X`) at cursor. */
export function toggleDeadNoteAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  durationId: NoteDurationId,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): TabBar[] {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  if (!bar || !col) return [...bars];

  const existing = col.notes.find((n) => n.stringIndex === cursor.stringIndex);
  if (existing) {
    return mapTargetNotes(bars, cursor, null, (note) => ({
      ...note,
      dead: !note.dead || undefined,
      harmonic: !note.dead ? undefined : note.harmonic,
    }));
  }

  const openMidi = getStringOpenMidi(cursor.stringIndex, tuning);
  const rhythm = chordEntryRhythm(col, cursor.stringIndex) ?? { durationSteps: durationIdToSteps(durationId, bar) };
  const deadNote: TabNote = {
    stringIndex: cursor.stringIndex,
    fret: 0,
    midiNote: openMidi,
    ...rhythm,
    dead: true,
  };

  const start = cursor.stepInBar;
  const end = Math.min(bar.stepsPerBar, start + rhythm.durationSteps);
  const columns = clearOverlappingRests(bar.columns, bar, start, end);
  const targetCol = columns[start]!;
  columns[start] = {
    ...targetCol,
    notes: [...targetCol.notes, deadNote].sort((a, b2) => a.stringIndex - b2.stringIndex),
    restDurationSteps: undefined,
  };
  const next = [...bars];
  next[cursor.barIndex] = { ...bar, columns };
  return next;
}

/** Toggles natural (`<12>`) or pinch (`P.H.`) harmonic on the active note(s). */
export function toggleHarmonic(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  kind: HarmonicKind,
): TabBar[] {
  return mapTargetNotes(bars, cursor, selection, (note) => ({
    ...note,
    harmonic: note.harmonic === kind ? undefined : kind,
    dead: note.harmonic === kind ? note.dead : undefined,
  }));
}

/** Sets bend contour style (`bend`, `bend-release`, `pre-bend`) on the active bent note. */
export function setBendStyleAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  bendStyle: BendStyle,
): TabBar[] {
  return mapTargetNotes(bars, cursor, null, (note) => ({
    ...note,
    technique: 'b',
    bendSemitones: note.bendSemitones ?? 2,
    bendStyle,
  }));
}

/** Toggles repeat-start (`|:`) or cycles repeat-end (`:| 2x` -> `4x` -> off) on a bar. */
export function toggleBarRepeat(
  bars: readonly TabBar[],
  barIndex: number,
  edge: 'start' | 'end',
): TabBar[] {
  if (!bars[barIndex]) return [...bars];
  return bars.map((bar, idx) => {
    if (idx !== barIndex) return bar;
    if (edge === 'start') {
      return { ...bar, repeatStart: !bar.repeatStart || undefined };
    }
    const nextCount = !bar.repeatEnd ? 2 : bar.repeatEnd === 2 ? 4 : undefined;
    return { ...bar, repeatEnd: nextCount };
  });
}

/** Copies all steps inside `selection` (or the single cursor step) into an offset-relative clipboard. */
export function copyStepsToClipboard(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabNoteClipboard | null {
  const steps: CopiedNoteStep[] = [];
  let offset = 0;

  if (!selection) {
    const col = bars[cursor.barIndex]?.columns[cursor.stepInBar];
    if (!col || (col.notes.length === 0 && !col.restDurationSteps)) return null;
    return {
      steps: [
        {
          offsetSteps: 0,
          notes: col.notes.map((n) => ({ ...n })),
          restDurationSteps: col.restDurationSteps,
          isPalmMuted: col.isPalmMuted,
        },
      ],
      spanSteps: 1,
    };
  }

  for (let b = selection.startBar; b <= selection.endBar; b += 1) {
    const bar = bars[b];
    if (!bar) continue;
    const sStart = b === selection.startBar ? selection.startStep : 0;
    const sEnd = b === selection.endBar ? selection.endStep : bar.stepsPerBar - 1;
    for (let s = sStart; s <= sEnd; s += 1) {
      const col = bar.columns[s]!;
      if (col.notes.length > 0 || col.restDurationSteps) {
        steps.push({
          offsetSteps: offset,
          notes: col.notes.map((n) => ({ ...n })),
          restDurationSteps: col.restDurationSteps,
          isPalmMuted: col.isPalmMuted,
        });
      }
      offset += 1;
    }
  }

  if (steps.length === 0) return null;
  return { steps, spanSteps: Math.max(1, offset) };
}

/** Pastes copied note steps starting at `cursor`, automatically appending blank bars if needed. */
export function pasteClipboardAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  clipboard: TabNoteClipboard,
): TabBar[] {
  if (clipboard.steps.length === 0 || bars.length === 0) return [...bars];

  const cloned: TabBar[] = bars.map((b) => ({
    ...b,
    columns: b.columns.map((c) => ({
      ...c,
      notes: c.notes.map((n) => ({ ...n })),
    })),
  }));

  const refBar = cloned[Math.min(cloned.length - 1, cursor.barIndex)]!;
  const stepMap: Array<{ barIndex: number; stepInBar: number }> = [];

  const ensureSlot = (targetOffset: number) => {
    let bIdx = cursor.barIndex;
    let sIdx = cursor.stepInBar;
    let remaining = targetOffset;
    while (remaining > 0) {
      const cur = cloned[bIdx]!;
      if (sIdx + 1 < cur.stepsPerBar) {
        sIdx += 1;
      } else {
        bIdx += 1;
        sIdx = 0;
        if (!cloned[bIdx]) {
          cloned.push(createEmptyBar(bIdx, refBar.beats ?? 4, refBar.stepsPerBar, { beatType: refBar.beatType }));
        }
      }
      remaining -= 1;
    }
    return { barIndex: bIdx, stepInBar: sIdx };
  };

  for (const item of clipboard.steps) {
    stepMap.push(ensureSlot(item.offsetSteps));
  }

  clipboard.steps.forEach((item, idx) => {
    const pos = stepMap[idx]!;
    const destBar = cloned[pos.barIndex];
    if (!destBar || !destBar.columns[pos.stepInBar]) return;
    const clampedRest =
      item.notes.length === 0 && item.restDurationSteps && item.restDurationSteps > 0
        ? Math.min(item.restDurationSteps, destBar.stepsPerBar - pos.stepInBar)
        : undefined;
    const occupiedSpan =
      item.notes.length > 0
        ? Math.max(1, ...item.notes.map((n) => n.durationSteps ?? 1))
        : (clampedRest ?? 1);
    destBar.columns = clearOverlappingRests(
      destBar.columns,
      destBar,
      pos.stepInBar,
      Math.min(destBar.stepsPerBar, pos.stepInBar + occupiedSpan),
    );
    const destCol = destBar.columns[pos.stepInBar]!;
    destBar.columns[pos.stepInBar] = {
      ...destCol,
      notes: item.notes.map((n) => ({ ...n })),
      restDurationSteps: clampedRest,
      isPalmMuted: Boolean(item.isPalmMuted),
    };
  });

  return reindexBars(cloned);
}

/** Transposes selected notes (or cursor note) by `semitones`, clamping frets cleanly to 0..24. */
export function transposeNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  semitones: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): TabBar[] {
  if (semitones === 0) return [...bars];
  return mapTargetNotes(bars, cursor, selection, (note) => {
    if (note.dead) return note;
    const nextFret = Math.max(0, Math.min(24, note.fret + semitones));
    const openMidi = getStringOpenMidi(note.stringIndex, tuning);
    return {
      ...note,
      fret: nextFret,
      midiNote: openMidi + nextFret,
    };
  });
}

/**
 * Guitar-Pro-style string shift (`Alt+Up` / `Alt+Down`): moves the cursor note onto an adjacent
 * string while recalculating the exact fret that preserves the same MIDI pitch.
 */
export function shiftNoteStringKeepPitch(
  bars: readonly TabBar[],
  cursor: TabCursor,
  deltaString: -1 | 1,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): { bars: TabBar[]; cursor: TabCursor; moved: boolean } {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  const note = col?.notes.find((n) => n.stringIndex === cursor.stringIndex);
  if (!bar || !col || !note) return { bars: [...bars], cursor, moved: false };

  const targetString = cursor.stringIndex + deltaString;
  if (targetString < 0 || targetString >= tuning.stringCount) {
    return { bars: [...bars], cursor, moved: false };
  }
  if (col.notes.some((n) => n.stringIndex === targetString)) {
    return { bars: [...bars], cursor, moved: false };
  }

  const targetOpenMidi = getStringOpenMidi(targetString, tuning);
  const nextFret = note.dead ? 0 : note.midiNote - targetOpenMidi;
  if (nextFret < 0 || nextFret > 24) {
    return { bars: [...bars], cursor, moved: false };
  }

  const nextBars = bars.map((b, bIdx) =>
    bIdx !== cursor.barIndex
      ? b
      : {
          ...b,
          columns: b.columns.map((c, sIdx) =>
            sIdx !== cursor.stepInBar
              ? c
              : {
                  ...c,
                  notes: c.notes
                    .map((n) =>
                      n.stringIndex !== cursor.stringIndex
                        ? n
                        : {
                            ...n,
                            stringIndex: targetString,
                            fret: nextFret,
                            midiNote: targetOpenMidi + nextFret,
                          },
                    )
                    .sort((a, b2) => a.stringIndex - b2.stringIndex),
                },
          ),
        },
  );

  return {
    bars: nextBars,
    cursor: { ...cursor, stringIndex: targetString },
    moved: true,
  };
}

/** Advances the cursor forward by `stepDelta` steps, wrapping across barlines cleanly. */
export function advanceCursorSteps(
  bars: readonly TabBar[],
  cursor: TabCursor,
  stepDelta: number,
): TabCursor {
  if (bars.length === 0 || stepDelta <= 0) return cursor;
  let bIdx = Math.max(0, Math.min(bars.length - 1, cursor.barIndex));
  let sIdx = cursor.stepInBar + stepDelta;
  while (bIdx < bars.length - 1 && sIdx >= bars[bIdx]!.stepsPerBar) {
    sIdx -= bars[bIdx]!.stepsPerBar;
    bIdx += 1;
  }
  const maxStep = Math.max(0, bars[bIdx]!.stepsPerBar - 1);
  return {
    ...cursor,
    barIndex: bIdx,
    stepInBar: Math.min(maxStep, sIdx),
  };
}

/** Toggles ghost note (`(n)` soft velocity) at cursor or across a selection range. */
export function toggleGhostNote(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  let anyGhost = false;
  for (let b = 0; b < bars.length; b += 1) {
    for (let s = 0; s < bars[b]!.columns.length; s += 1) {
      const inTarget = selection
        ? isStepInSelection(b, s, selection)
        : b === cursor.barIndex && s === cursor.stepInBar;
      if (!inTarget) continue;
      if (bars[b]!.columns[s]!.notes.some((n) => (selection || n.stringIndex === cursor.stringIndex) && n.ghost)) {
        anyGhost = true;
      }
    }
  }
  const nextGhost = !anyGhost;
  return mapTargetNotes(bars, cursor, selection, (note) => ({
    ...note,
    ghost: nextGhost || undefined,
    accent: nextGhost ? undefined : note.accent,
    dead: nextGhost ? undefined : note.dead,
  }));
}

/** Toggles let ring (`let ring` extended sustain) at cursor or across a selection range. */
export function toggleLetRing(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  let anyLetRing = false;
  for (let b = 0; b < bars.length; b += 1) {
    for (let s = 0; s < bars[b]!.columns.length; s += 1) {
      const inTarget = selection
        ? isStepInSelection(b, s, selection)
        : b === cursor.barIndex && s === cursor.stepInBar;
      if (!inTarget) continue;
      if (bars[b]!.columns[s]!.notes.some((n) => (selection || n.stringIndex === cursor.stringIndex) && n.letRing)) {
        anyLetRing = true;
      }
    }
  }
  const nextLetRing = !anyLetRing;
  return mapTargetNotes(bars, cursor, selection, (note) => ({
    ...note,
    letRing: nextLetRing || undefined,
  }));
}

/** Toggles accent (`>` emphasized attack) at cursor or across a selection range. */
export function toggleAccent(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  let anyAccent = false;
  for (let b = 0; b < bars.length; b += 1) {
    for (let s = 0; s < bars[b]!.columns.length; s += 1) {
      const inTarget = selection
        ? isStepInSelection(b, s, selection)
        : b === cursor.barIndex && s === cursor.stepInBar;
      if (!inTarget) continue;
      if (bars[b]!.columns[s]!.notes.some((n) => (selection || n.stringIndex === cursor.stringIndex) && n.accent)) {
        anyAccent = true;
      }
    }
  }
  const nextAccent = !anyAccent;
  return mapTargetNotes(bars, cursor, selection, (note) => ({
    ...note,
    accent: nextAccent || undefined,
    ghost: nextAccent ? undefined : note.ghost,
  }));
}

/** Cycles alternate ending (volta) bracket on a bar: none -> 1st ending -> 2nd ending -> none. */
export function cycleBarVolta(bars: readonly TabBar[], barIndex: number): TabBar[] {
  if (!bars[barIndex]) return [...bars];
  return bars.map((bar, idx) => {
    if (idx !== barIndex) return bar;
    const nextVolta = !bar.volta ? 1 : bar.volta === 1 ? 2 : undefined;
    return { ...bar, volta: nextVolta };
  });
}

/**
 * Expands a score's bars into the exact Guitar Pro playback sequence honoring repeat barlines
 * (`repeatStart` `|:`, `repeatEnd` `:| Nx`), alternate endings (`volta` `1.` / `2.`), and
 * musical roadmaps (`Segno`, `Coda`, `To Coda`, `D.S. al Coda`, `D.C. al Coda`, `D.S./D.C. al Fine`, `Fine`).
 * Bounded safely so malformed repeat/roadmap configurations can never infinite-loop.
 */
export function buildPlaybackBarOrder(bars: readonly TabBar[], maxBars = 4096): number[] {
  if (bars.length === 0) return [];
  const order: number[] = [];
  const passCountByEndBar = new Map<number, number>();
  const segnoIdx = bars.findIndex((b) => b.roadmap === 'segno');
  const codaIdx = bars.findIndex((b) => b.roadmap === 'coda');
  let repeatAnchor = 0;
  let tookRoadmapJump = false;
  let i = 0;

  while (i < bars.length && order.length < maxBars) {
    const bar = bars[i]!;
    if (bar.repeatStart) {
      repeatAnchor = i;
    }

    // Determine current repeat pass for the enclosing repeat block (1-based)
    let upcomingEndIdx = -1;
    for (let k = i; k < bars.length; k += 1) {
      if (k > i && bars[k]!.repeatStart) break;
      if (bars[k]!.repeatEnd && bars[k]!.repeatEnd! >= 2) {
        upcomingEndIdx = k;
        break;
      }
    }
    const currentPass = upcomingEndIdx >= 0 ? (passCountByEndBar.get(upcomingEndIdx) ?? 0) + 1 : 1;

    // Skip 1st ending on repeat pass 2+ if a 2nd ending exists after the repeat end
    if (bar.volta === 1 && currentPass > 1 && upcomingEndIdx >= i) {
      const nextAfterRepeat = upcomingEndIdx + 1;
      if (nextAfterRepeat < bars.length && bars[nextAfterRepeat]!.volta === 2) {
        repeatAnchor = nextAfterRepeat;
        i = nextAfterRepeat;
        continue;
      }
    }

    order.push(i);

    // After jumping via D.S./D.C., honor Fine (end piece) and To Coda (jump to Coda)
    if (tookRoadmapJump) {
      if (bar.roadmap === 'fine') break;
      if (bar.roadmap === 'to-coda' && codaIdx >= 0 && codaIdx !== i) {
        i = codaIdx;
        continue;
      }
    }

    if (bar.repeatEnd && bar.repeatEnd >= 2) {
      const completedPasses = (passCountByEndBar.get(i) ?? 0) + 1;
      passCountByEndBar.set(i, completedPasses);
      if (completedPasses < bar.repeatEnd) {
        i = repeatAnchor;
        continue;
      }
      // Repeat finished: advance anchor past this closed repeat block
      repeatAnchor = i + 1;
    }

    if (!tookRoadmapJump) {
      if ((bar.roadmap === 'ds-al-coda' || bar.roadmap === 'ds-al-fine') && segnoIdx >= 0) {
        tookRoadmapJump = true;
        i = segnoIdx;
        continue;
      }
      if (bar.roadmap === 'dc-al-coda' || bar.roadmap === 'dc-al-fine') {
        tookRoadmapJump = true;
        i = 0;
        continue;
      }
    }

    i += 1;
  }

  return order;
}

/** Finds the closest playable (stringIndex, fret) to `preferredString` for a detected MIDI pitch. */
export function findBestTabPositionForMidi(
  midiNote: number,
  preferredString: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): { stringIndex: number; fret: number } | null {
  let best: { stringIndex: number; fret: number; score: number } | null = null;
  const roundedMidi = Math.round(midiNote);

  for (let s = 0; s < tuning.stringCount; s += 1) {
    const fret = roundedMidi - getStringOpenMidi(s, tuning);
    if (fret < 0 || fret > 24) continue;
    // Prefer strings close to the cursor string and ergonomic mid-neck frets (0..15)
    const stringPenalty = Math.abs(s - preferredString) * 4;
    const highFretPenalty = fret > 15 ? (fret - 15) * 1.5 : 0;
    const score = stringPenalty + highFretPenalty + fret * 0.15;
    if (!best || score < best.score) {
      best = { stringIndex: s, fret, score };
    }
  }

  return best ? { stringIndex: best.stringIndex, fret: best.fret } : null;
}
