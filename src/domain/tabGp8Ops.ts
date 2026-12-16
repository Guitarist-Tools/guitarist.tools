import type {
  BrushKind,
  DynamicLevel,
  FadeKind,
  LeftHandFinger,
  PickStrokeKind,
  SlideKind,
  TabBar,
  TabColumn,
  TabNote,
  TremoloPickSpeed,
  TupletDivision,
  VibratoKind,
  WhammyKind,
} from './tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getStringOpenMidi,
  type GuitarTuningConfig,
} from './tuning';
import { clearOverlappingRests } from './tabBars';
import {
  isStepInSelection,
  reindexBars,
  type TabCursor,
  type TabSelectionRange,
} from './tabBuilder';
import type { TabNoteClipboard } from './tabAuthoringOps';

export const DYNAMIC_LEVELS: readonly DynamicLevel[] = [
  'ppp',
  'pp',
  'p',
  'mp',
  'mf',
  'f',
  'ff',
  'fff',
];

export const KEY_SIGNATURES: readonly { readonly id: string; readonly label: string; readonly pcs: readonly number[] }[] = [
  { id: 'C', label: 'C Maj / A Min', pcs: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'G', label: 'G Maj / E Min (1♯)', pcs: [7, 9, 11, 0, 2, 4, 6] },
  { id: 'D', label: 'D Maj / B Min (2♯)', pcs: [2, 4, 6, 7, 9, 11, 1] },
  { id: 'A', label: 'A Maj / F♯ Min (3♯)', pcs: [9, 11, 1, 2, 4, 6, 8] },
  { id: 'E', label: 'E Maj / C♯ Min (4♯)', pcs: [4, 6, 8, 9, 11, 1, 3] },
  { id: 'B', label: 'B Maj / G♯ Min (5♯)', pcs: [11, 1, 3, 4, 6, 8, 10] },
  { id: 'F', label: 'F Maj / D Min (1♭)', pcs: [5, 7, 9, 10, 0, 2, 4] },
  { id: 'Bb', label: 'B♭ Maj / G Min (2♭)', pcs: [10, 0, 2, 3, 5, 7, 9] },
  { id: 'Eb', label: 'E♭ Maj / C Min (3♭)', pcs: [3, 5, 7, 8, 10, 0, 2] },
  { id: 'Ab', label: 'A♭ Maj / F Min (4♭)', pcs: [8, 10, 0, 1, 3, 5, 7] },
];

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

function mapTargetedNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  transform: (note: TabNote, bar: TabBar, col: TabColumn, bIdx: number, sIdx: number) => TabNote,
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
        const nextNotes = col.notes.map((n) =>
          selection || n.stringIndex === cursor.stringIndex
            ? transform(n, bar, col, bIdx, sIdx)
            : n,
        );
        return {
          ...col,
          notes: nextNotes,
          isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
        };
      }),
    };
  });
}

function mapTargetedColumns(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  transform: (col: TabColumn, bar: TabBar) => TabColumn,
): TabBar[] {
  return bars.map((bar, bIdx) => {
    const touchesBar = selection
      ? bIdx >= selection.startBar && bIdx <= selection.endBar
      : bIdx === cursor.barIndex;
    if (!touchesBar) return bar;
    return {
      ...bar,
      columns: bar.columns.map((col, sIdx) => {
        const inTarget = selection
          ? isStepInSelection(bIdx, sIdx, selection)
          : sIdx === cursor.stepInBar;
        return inTarget ? transform(col, bar) : col;
      }),
    };
  });
}

function findNextNoteOnSameString(
  bars: readonly TabBar[],
  barIndex: number,
  stepInBar: number,
  stringIndex: number,
): TabNote | null {
  for (let b = barIndex; b <= Math.min(bars.length - 1, barIndex + 1); b += 1) {
    const bar = bars[b];
    if (!bar) continue;
    const startStep = b === barIndex ? stepInBar + 1 : 0;
    for (let s = startStep; s < bar.columns.length; s += 1) {
      const match = bar.columns[s]?.notes.find((n) => n.stringIndex === stringIndex);
      if (match) return match;
    }
  }
  return null;
}

/**
 * Guitar Pro 8 smart `H` key: automatically chooses Hammer-On (`h`) when the next note on
 * the same string is higher, or Pull-Off (`p`) when lower; toggles off if already legato.
 */
export function toggleSmartLegato(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note, _bar, _col, bIdx, sIdx) => {
    if (note.technique === 'h' || note.technique === 'p') {
      return { ...note, technique: undefined };
    }
    const next = findNextNoteOnSameString(bars, bIdx, sIdx, note.stringIndex);
    const inferred: 'h' | 'p' = next && next.fret < note.fret ? 'p' : 'h';
    return { ...note, technique: inferred, bendSemitones: undefined };
  });
}

/** Toggles double-dotted duration (`1.75×`, GP8 `Shift+.`) at cursor or selection. */
export function toggleDoubleDottedNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
): TabBar[] {
  return bars.map((bar, bIdx) => {
    const touchesBar = selection
      ? bIdx >= selection.startBar && bIdx <= selection.endBar
      : bIdx === cursor.barIndex;
    if (!touchesBar) return bar;

    let columns = [...bar.columns];
    let changed = false;
    for (let sIdx = 0; sIdx < columns.length; sIdx += 1) {
      const col = columns[sIdx]!;
      if (col.notes.length === 0) continue;
      const inTarget = selection
        ? isStepInSelection(bIdx, sIdx, selection)
        : sIdx === cursor.stepInBar;
      if (!inTarget) continue;

      let maxExtendedSteps = 0;
      const nextNotes = col.notes.map((note) => {
        if (!selection && note.stringIndex !== cursor.stringIndex) return note;
        changed = true;
        const turningOn = !note.doubleDotted;
        const curSteps = Math.max(1, note.durationSteps ?? 2);
        const nextSteps = turningOn
          ? Math.min(bar.stepsPerBar, Math.max(curSteps + 1, Math.round(curSteps * 1.75)))
          : Math.max(1, Math.round(curSteps / 1.75));
        if (turningOn) maxExtendedSteps = Math.max(maxExtendedSteps, nextSteps);
        return {
          ...note,
          dotted: turningOn ? undefined : note.dotted,
          doubleDotted: turningOn || undefined,
          durationSteps: nextSteps,
        };
      });

      if (maxExtendedSteps > 0) {
        columns = clearOverlappingRests(columns, bar, sIdx, Math.min(bar.stepsPerBar, sIdx + maxExtendedSteps));
      }
      columns[sIdx] = { ...columns[sIdx]!, notes: nextNotes };
    }
    return changed ? { ...bar, columns } : bar;
  });
}

/** Sets or toggles a general tuplet division (`3 | 5 | 6 | 7`) on targeted notes. */
export function setNoteTuplet(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  tuplet: TupletDivision | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => ({
    ...note,
    tuplet: note.tuplet === tuplet ? undefined : tuplet,
  }));
}

/** Toggles tapping (`T`), staccato (`.`), heavy accent/marcato (`^`), or grace note (`G`). */
export function toggleNoteFlag(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  flag: 'tapped' | 'staccato' | 'heavyAccent' | 'grace',
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => {
    const nextVal = !note[flag] || undefined;
    if (flag === 'heavyAccent') {
      return {
        ...note,
        heavyAccent: nextVal,
        accent: nextVal ? undefined : note.accent,
        ghost: nextVal ? undefined : note.ghost,
      };
    }
    return { ...note, [flag]: nextVal };
  });
}

/** Sets or toggles slide variant (`shift`, `legato`, `in-below`, `in-above`, `out-down`, `out-up`). */
export function setNoteSlideKind(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  slideKind: SlideKind | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => {
    const toggleOff = slideKind !== undefined && note.slideKind === slideKind && note.technique === 's';
    if (!slideKind || toggleOff) {
      return {
        ...note,
        slideKind: undefined,
        technique: note.technique === 's' ? undefined : note.technique,
      };
    }
    return {
      ...note,
      technique: 's',
      slideKind,
      bendSemitones: undefined,
    };
  });
}

/** Sets or toggles vibrato style (`standard` or `wide`). */
export function setNoteVibratoKind(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  vibratoKind: VibratoKind | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => {
    const curKind = note.vibratoKind ?? (note.technique === 'v' ? 'standard' : undefined);
    const toggleOff = vibratoKind !== undefined && curKind === vibratoKind;
    if (!vibratoKind || toggleOff) {
      return {
        ...note,
        vibratoKind: undefined,
        technique: note.technique === 'v' ? undefined : note.technique,
      };
    }
    return {
      ...note,
      technique: 'v',
      vibratoKind,
      bendSemitones: undefined,
    };
  });
}

/** Sets or toggles whammy bar modulation (`dive`, `dip`, `pre-dive`, `flutter`). */
export function setNoteWhammy(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  whammy: WhammyKind | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => ({
    ...note,
    whammy: note.whammy === whammy ? undefined : whammy,
  }));
}

/** Sets or toggles tremolo picking speed (`1/8`, `1/16`, `1/32`). */
export function setNoteTremoloPick(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  speed: TremoloPickSpeed | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => ({
    ...note,
    tremoloPick: note.tremoloPick === speed ? undefined : speed,
  }));
}

/** Sets or toggles trill alternation fret (defaults to `note.fret + 2` when toggled on). */
export function toggleNoteTrill(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  trillFret?: number,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => {
    if (trillFret === undefined && note.trillFret !== undefined) {
      return { ...note, trillFret: undefined };
    }
    const targetFret = Math.max(0, Math.min(24, trillFret ?? Math.min(24, note.fret + 2)));
    return { ...note, trillFret: targetFret };
  });
}

/** Sets or toggles volume swell / fade (`in`, `out`, `swell`). */
export function setNoteFade(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  fade: FadeKind | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => ({
    ...note,
    fade: note.fade === fade ? undefined : fade,
  }));
}

/** Sets or toggles left-hand fingering (`1..4`, `T`). */
export function setNoteFinger(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  finger: LeftHandFinger | undefined,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note) => ({
    ...note,
    finger: note.finger === finger ? undefined : finger,
  }));
}

/** Sets column-level dynamic marking (`ppp..fff`). */
export function setColumnDynamic(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  dynamic: DynamicLevel | undefined,
): TabBar[] {
  return mapTargetedColumns(bars, cursor, selection, (col) => ({
    ...col,
    dynamic: col.dynamic === dynamic ? undefined : dynamic,
  }));
}

/** Sets column-level pick stroke direction (`down` / `up`). */
export function setColumnPickStroke(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  pickStroke: PickStrokeKind | undefined,
): TabBar[] {
  return mapTargetedColumns(bars, cursor, selection, (col) => ({
    ...col,
    pickStroke: col.pickStroke === pickStroke ? undefined : pickStroke,
  }));
}

/** Sets column-level brush / arpeggio / rasgueado roll. */
export function setColumnBrush(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  brush: BrushKind | undefined,
): TabBar[] {
  return mapTargetedColumns(bars, cursor, selection, (col) => ({
    ...col,
    brush: col.brush === brush ? undefined : brush,
  }));
}

/** Sets column-level hairpin (`cresc` / `decresc`), chord symbol, annotation text, or lyric syllable. */
export function setColumnMeta(
  bars: readonly TabBar[],
  cursor: TabCursor,
  patch: {
    chordName?: string | undefined;
    annotation?: string | undefined;
    lyric?: string | undefined;
    hairpin?: 'cresc' | 'decresc' | undefined;
  },
): TabBar[] {
  return mapTargetedColumns(bars, cursor, null, (col) => {
    const nextChordName = 'chordName' in patch ? (patch.chordName?.trim() || undefined) : col.chordName;
    const chordPatch = 'chordName' in patch
      ? {
          chordName: nextChordName,
          ...(nextChordName !== col.chordName ? { chordSpec: undefined } : {}),
        }
      : {};
    return {
      ...col,
      ...chordPatch,
      ...('annotation' in patch ? { annotation: patch.annotation?.trim() || undefined } : {}),
      ...('lyric' in patch ? { lyric: patch.lyric?.trim() || undefined } : {}),
      ...('hairpin' in patch ? { hairpin: col.hairpin === patch.hairpin ? undefined : patch.hairpin } : {}),
    };
  });
}

/**
 * Guitar Pro 8 Ripple Insert Beat (`Insert`): shifts columns right by 1 step within the current
 * bar from `cursor.stepInBar`, opening a clean empty slot at the cursor.
 */
export function rippleInsertBeat(bars: readonly TabBar[], cursor: TabCursor): TabBar[] {
  const bar = bars[cursor.barIndex];
  if (!bar) return [...bars];
  return reindexBars(
    bars.map((b, bIdx) => {
      if (bIdx !== cursor.barIndex) return b;
      const emptyCol: TabColumn = {
        id: `b${bIdx}-s${cursor.stepInBar}`,
        barIndex: bIdx,
        stepInBar: cursor.stepInBar,
        notes: [],
        isPalmMuted: false,
      };
      const nextCols = [...b.columns];
      nextCols.splice(cursor.stepInBar, 0, emptyCol);
      nextCols.length = b.stepsPerBar;
      return { ...b, columns: nextCols };
    }),
  );
}

/**
 * Guitar Pro 8 Ripple Delete Beat: removes the column at `cursor.stepInBar` and shifts subsequent
 * beats in the bar left by 1 step, appending an empty step at the end.
 */
export function rippleDeleteBeat(bars: readonly TabBar[], cursor: TabCursor): TabBar[] {
  const bar = bars[cursor.barIndex];
  if (!bar) return [...bars];
  return reindexBars(
    bars.map((b, bIdx) => {
      if (bIdx !== cursor.barIndex) return b;
      const nextCols = b.columns.filter((_, sIdx) => sIdx !== cursor.stepInBar);
      nextCols.push({
        id: `b${bIdx}-s${b.stepsPerBar - 1}`,
        barIndex: bIdx,
        stepInBar: b.stepsPerBar - 1,
        notes: [],
        isPalmMuted: false,
      });
      return { ...b, columns: nextCols };
    }),
  );
}

/**
 * Scales note durations in the active selection (or cursor step) by `factor` (`2` = double,
 * `0.5` = halve), mirroring Guitar Pro 8's "Double / Halve Durations" tool.
 */
export function scaleSelectionDurations(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  factor: 2 | 0.5,
): TabBar[] {
  return mapTargetedNotes(bars, cursor, selection, (note, bar) => {
    const cur = Math.max(1, note.durationSteps ?? 1);
    const next = Math.max(1, Math.min(bar.stepsPerBar, Math.round(cur * factor)));
    return { ...note, durationSteps: next };
  });
}

/**
 * Guitar Pro 8 "Special Paste — Effects Only": applies techniques, dynamics, harmonics, bends,
 * and articulations from `clipboard` onto existing notes starting at `cursor` without changing pitches.
 */
export function pasteEffectsOnlyAtCursor(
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

  for (const item of clipboard.steps) {
    let bIdx = cursor.barIndex;
    let sIdx = cursor.stepInBar + item.offsetSteps;
    while (bIdx < cloned.length && sIdx >= cloned[bIdx]!.stepsPerBar) {
      sIdx -= cloned[bIdx]!.stepsPerBar;
      bIdx += 1;
    }
    const destCol = cloned[bIdx]?.columns[sIdx];
    if (!destCol || destCol.notes.length === 0) continue;
    const srcLead = item.notes[0];
    if (!srcLead) continue;
    destCol.notes = destCol.notes.map((n) => {
      const matchedSrc = item.notes.find((s) => s.stringIndex === n.stringIndex) ?? srcLead;
      return {
        ...n,
        technique: matchedSrc.technique,
        bendSemitones: matchedSrc.bendSemitones,
        bendStyle: matchedSrc.bendStyle,
        harmonic: matchedSrc.harmonic,
        accent: matchedSrc.accent,
        heavyAccent: matchedSrc.heavyAccent,
        staccato: matchedSrc.staccato,
        ghost: matchedSrc.ghost,
        letRing: matchedSrc.letRing,
        tapped: matchedSrc.tapped,
        slideKind: matchedSrc.slideKind,
        vibratoKind: matchedSrc.vibratoKind,
        whammy: matchedSrc.whammy,
        tremoloPick: matchedSrc.tremoloPick,
        fade: matchedSrc.fade,
      };
    });
    destCol.isPalmMuted = destCol.notes.some((n) => n.technique === 'pm');
  }
  return cloned;
}

/**
 * Smart Guitar Pro 8 Transpose:
 * - `'chromatic'`: shifts by `semitones`, automatically re-voicing to an adjacent playable string
 *   if `fret + semitones` would fall below 0 or above 24 (instead of clamping/flattening intervals!).
 * - `'diatonic'`: shifts by scale degrees inside `keySignature` (default `'C'`).
 */
export function smartTransposeNotes(
  bars: readonly TabBar[],
  cursor: TabCursor,
  selection: TabSelectionRange | null,
  opts: {
    mode: 'chromatic' | 'diatonic';
    amount: number;
    keySignature?: string;
    tuning?: GuitarTuningConfig;
  },
): TabBar[] {
  const { mode, amount, keySignature = 'C', tuning = DEFAULT_GUITAR_TUNING_CONFIG } = opts;
  if (amount === 0) return [...bars];

  const keyDef = KEY_SIGNATURES.find((k) => k.id === keySignature) ?? KEY_SIGNATURES[0]!;
  // Sort scale pitch classes in ascending C-anchored order (0..11) so octave increments
  // occur strictly across the C boundary rather than wrapping when crossing the key tonic.
  const cAnchoredPcs = [...keyDef.pcs].sort((a, b) => a - b);

  const shiftMidi = (midi: number): number => {
    if (mode === 'chromatic') return midi + amount;
    const pc = ((midi % 12) + 12) % 12;
    const scaleLen = cAnchoredPcs.length;
    let anchorOctave = Math.floor(midi / 12);
    let anchorIdx = cAnchoredPcs.indexOf(pc);

    if (anchorIdx < 0) {
      // Non-diatonic chromatic note: anchor to the adjacent scale degree behind the step direction.
      if (amount > 0) {
        let idx = -1;
        for (let i = scaleLen - 1; i >= 0; i -= 1) {
          if (cAnchoredPcs[i]! < pc) {
            idx = i;
            break;
          }
        }
        if (idx < 0) {
          anchorOctave -= 1;
          idx = scaleLen - 1;
        }
        anchorIdx = idx;
      } else {
        let idx = -1;
        for (let i = 0; i < scaleLen; i += 1) {
          if (cAnchoredPcs[i]! > pc) {
            idx = i;
            break;
          }
        }
        if (idx < 0) {
          anchorOctave += 1;
          idx = 0;
        }
        anchorIdx = idx;
      }
    }

    const targetDeg = anchorIdx + amount;
    const octaveShift = Math.floor(targetDeg / scaleLen);
    const wrappedDeg = ((targetDeg % scaleLen) + scaleLen) % scaleLen;
    return (anchorOctave + octaveShift) * 12 + cAnchoredPcs[wrappedDeg]!;
  };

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

        const usedStrings = new Set<number>(
          col.notes
            .filter((n) => !selection && n.stringIndex !== cursor.stringIndex)
            .map((n) => n.stringIndex),
        );

        const nextNotes = col.notes
          .map((note) => {
            if (!selection && note.stringIndex !== cursor.stringIndex) return note;
            if (note.dead) {
              usedStrings.add(note.stringIndex);
              return note;
            }
            const nextMidi = shiftMidi(note.midiNote);
            const sameStringFret = nextMidi - getStringOpenMidi(note.stringIndex, tuning);
            if (sameStringFret >= 0 && sameStringFret <= 24 && !usedStrings.has(note.stringIndex)) {
              usedStrings.add(note.stringIndex);
              return { ...note, fret: sameStringFret, midiNote: nextMidi };
            }
            // Smart re-voicing onto nearest free string that can play `nextMidi`
            let best: { stringIndex: number; fret: number; score: number } | null = null;
            for (let s = 0; s < tuning.stringCount; s += 1) {
              if (usedStrings.has(s)) continue;
              const f = nextMidi - getStringOpenMidi(s, tuning);
              if (f < 0 || f > 24) continue;
              const score = Math.abs(s - note.stringIndex) * 5 + Math.abs(f - note.fret);
              if (!best || score < best.score) {
                best = { stringIndex: s, fret: f, score };
              }
            }
            if (best) {
              usedStrings.add(best.stringIndex);
              return {
                ...note,
                stringIndex: best.stringIndex,
                fret: best.fret,
                midiNote: nextMidi,
              };
            }
            const clampedFret = Math.max(0, Math.min(24, sameStringFret));
            usedStrings.add(note.stringIndex);
            return {
              ...note,
              fret: clampedFret,
              midiNote: getStringOpenMidi(note.stringIndex, tuning) + clampedFret,
            };
          })
          .sort((a, b2) => a.stringIndex - b2.stringIndex);

        return { ...col, notes: nextNotes };
      }),
    };
  });
}

const CHORD_TEMPLATES: readonly { readonly suffix: string; readonly intervals: readonly number[] }[] = [
  { suffix: '', intervals: [0, 4, 7] },
  { suffix: 'm', intervals: [0, 3, 7] },
  { suffix: '5', intervals: [0, 7] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: 'dim', intervals: [0, 3, 6] },
  { suffix: 'aug', intervals: [0, 4, 8] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'm7b5', intervals: [0, 3, 6, 10] },
  { suffix: 'add9', intervals: [0, 2, 4, 7] },
  { suffix: 'madd9', intervals: [0, 2, 3, 7] },
  { suffix: '6', intervals: [0, 4, 7, 9] },
  { suffix: 'm6', intervals: [0, 3, 7, 9] },
];

/**
 * Guitar Pro 8 Chord Analyzer (`A` key): detects a clean guitar chord symbol (including power
 * chords, triads, 7ths, sus, add9, and slash inversions) from simultaneous notes in a column.
 */
export function detectChordNameFromNotes(notes: readonly TabNote[]): string | null {
  const pitched = notes.filter((n) => !n.dead);
  if (pitched.length < 2) return null;

  const sortedByPitch = [...pitched].sort((a, b) => a.midiNote - b.midiNote);
  const bassPc = ((sortedByPitch[0]!.midiNote % 12) + 12) % 12;
  const uniquePcs = Array.from(new Set(sortedByPitch.map((n) => ((n.midiNote % 12) + 12) % 12)));
  if (uniquePcs.length < 2) return null;

  let bestName: string | null = null;
  let bestScore = -1;

  for (const rootPc of uniquePcs) {
    const intervals = new Set(uniquePcs.map((pc) => (pc - rootPc + 12) % 12));
    for (const tpl of CHORD_TEMPLATES) {
      if (tpl.intervals.length !== intervals.size) continue;
      if (tpl.intervals.every((iv) => intervals.has(iv))) {
        const isRootPosition = rootPc === bassPc;
        const score = (isRootPosition ? 20 : 10) + tpl.intervals.length;
        if (score > bestScore) {
          bestScore = score;
          const rootName = NOTE_NAMES_SHARP[rootPc]!;
          bestName = isRootPosition
            ? `${rootName}${tpl.suffix}`
            : `${rootName}${tpl.suffix}/${NOTE_NAMES_SHARP[bassPc]!}`;
        }
      }
    }
  }

  return bestName;
}
