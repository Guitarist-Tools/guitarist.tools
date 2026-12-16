import type { SequenceChord } from './chordSequence';
import { findChordVoicings, isChordShapeValid } from './chordVoicings';
import { pruneVoicingOptions } from './sequenceVoicings';
import type { Study, TabMaterial } from './studyTypes';
import { recomputeBarsMidiForTuning } from './tabModel';
import { sameTuning, type GuitarTuningConfig } from './tuning';

/** Keep the sounding pitches and voice order, including when extra strings
 * are above the original set (e.g. a high C on bass). At most 8 choose 4 grips. */
function retuneVoicing(chord: SequenceChord, from: GuitarTuningConfig, to: GuitarTuningConfig): SequenceChord {
  if (!chord.frets) return chord;
  const notes = chord.frets.flatMap((fret, string) =>
    fret === null ? [] : [{ string, fret, pitch: from.midiNotes[string]! + fret }]);
  const frets = Array<number | null>(to.stringCount).fill(null);
  let best: SequenceChord['frets'] = null;
  let distance = Infinity;

  function place(voice: number, start: number, cost: number) {
    if (cost >= distance) return;
    const note = notes[voice];
    if (!note) {
      if (isChordShapeValid(chord.spec, to, { frets }, 24)) {
        best = [...frets];
        distance = cost;
      }
      return;
    }
    for (let i = start; i <= to.stringCount - (notes.length - voice); i++) {
      const fret = note.pitch - to.midiNotes[i]!;
      if (fret < 0 || fret > 24) continue;
      frets[i] = fret;
      place(voice + 1, i + 1, cost + Math.abs(i - note.string) + Math.abs(fret - note.fret));
      frets[i] = null;
    }
  }
  place(0, 0, 0);
  const reference = to.midiNotes.map((_, i) => chord.frets?.[i] ?? null);
  const grip = best ?? findChordVoicings(chord.spec, to, 1, 24, reference)[0]?.frets ?? null;
  return { ...chord, frets: grip, sourceFrets: undefined };
}

/** Reject a smaller neck if any TAB note would be lost. */
export function retuneTab(tab: TabMaterial, tuning: GuitarTuningConfig): TabMaterial | undefined {
  if (sameTuning(tab.tuning, tuning)) return tab;
  if (tab.bars.some(bar => bar.columns.some(column =>
    column.notes.some(note => note.stringIndex >= tuning.stringCount)))) return;
  return { ...tab, tuning, bars: recomputeBarsMidiForTuning(tab.bars, tuning) };
}

/** Only retune the exercise's copy, preserving the pinned source. */
export function retuneStudy(study: Study, tuning: GuitarTuningConfig): Study | undefined {
  const { tab, harmony } = study;
  const next = { ...study, tuning };
  if (tuning.stringCount !== study.tuning.stringCount) {
    const selected = study.strings.filter(n => n <= tuning.stringCount);
    next.strings = study.strings.length === study.tuning.stringCount || !selected.length
      ? tuning.midiNotes.map((_, i) => i + 1) : selected;
  }
  if (tab) {
    next.tab = retuneTab(tab, tuning);
    if (!next.tab) return;
  }
  if (harmony && !sameTuning(harmony.sequence.tuning, tuning)) {
    const { sequence } = harmony;
    const chords = sequence.chords.map(chord => retuneVoicing(chord, sequence.tuning, tuning));
    const voicingOptions = pruneVoicingOptions(harmony.voicingOptions, chords, {
      previousChords: sequence.chords,
      stringCount: tuning.stringCount,
    });
    const nextHarmony = { ...harmony, sequence: { ...sequence, tuning, chords } };
    if (voicingOptions) nextHarmony.voicingOptions = voicingOptions;
    else delete nextHarmony.voicingOptions;
    next.harmony = nextHarmony;
  }
  return next;
}
