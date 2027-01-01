import { useState } from 'react';
import type { ChordSequence } from '../../domain/chordSequence';
import { sequenceHandPosition, transposeSequence, type TransposeMode } from '../../domain/chordTranspose';
import { formatChordSymbol } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { HandSpanCalibration } from '../../domain/handSpan';
import type { FretCountOption } from '../../domain/modes/types';
import { useI18n } from '../../i18n/useI18n';

interface Transposition {
  readonly sequence: ChordSequence;
  readonly anchor: number | undefined;
  readonly semitones: number;
  readonly applied: boolean;
}

/** Keep repeated transpositions anchored until the player changes the starting grip or tuning. */
export function useSequenceTranspose(
  sequence: ChordSequence,
  numFrets: FretCountOption,
  accidentalStyle: AccidentalStyle,
  onChange: (sequence: ChordSequence) => void,
  handSpan?: HandSpanCalibration,
) {
  const { t } = useI18n();
  const [last, setLast] = useState<Transposition | null>(null);

  function transpose(semitones: number, mode: TransposeMode) {
    const first = sequence.chords.find(chord => chord.frets);
    const priorFirst = last?.sequence.chords.find(chord => chord.frets);
    const keepAnchor = last && last.sequence.tuning === sequence.tuning
      && first?.id === priorFirst?.id && first?.frets === priorFirst?.frets;
    const anchor = (keepAnchor ? last.anchor : undefined) ?? sequenceHandPosition(sequence);
    const result = transposeSequence(sequence, semitones, mode, numFrets, anchor, handSpan);
    if (result) onChange(result);
    setLast({ sequence: result ?? sequence, anchor, semitones, applied: result !== null });
  }

  let status = '';
  const first = sequence.chords[0];
  if (first && last?.sequence.chords === sequence.chords) {
    if (last.applied) {
      const semitones = last.semitones > 0 ? `+${last.semitones}` : String(last.semitones);
      status = t('chords.transposeApplied', { semitones, chord: formatChordSymbol(first.spec, accidentalStyle) });
      const count = sequence.chords.filter(chord => !chord.frets).length;
      if (count) status += ' ' + t('chords.transposeMissing', { count });
    } else {
      status = t('chords.transposeShapeUnavailable');
    }
  }

  return { transpose, status };
}
