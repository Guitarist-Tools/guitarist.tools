import { useState } from 'react';
import type { ChordSequence } from '../../domain/chordSequence';
import { sequenceHandPosition, transposeSequence, type TransposeMode } from '../../domain/chordTranspose';
import { formatChordSymbol } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { HandSpanCalibration } from '../../domain/handSpan';
import type { FretCountOption } from '../../domain/modes/types';
import { useI18n } from '../../i18n/useI18n';

export interface TransposePreview {
  readonly result: ChordSequence;
  readonly anchor: number | undefined;
  readonly semitones: number;
  readonly nextTransposition: number;
  readonly mode: TransposeMode;
  readonly firstChord: string;
  readonly missingCount: number;
}

interface AnchorState {
  readonly sequence: ChordSequence;
  readonly anchor: number | undefined;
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
  const [anchorState, setAnchorState] = useState<AnchorState | null>(null);
  const [failedFor, setFailedFor] = useState<ChordSequence | null>(null);

  function preview(semitones: number, mode: TransposeMode): TransposePreview | null {
    const first = sequence.chords.find((chord) => chord.frets);
    const priorFirst = anchorState?.sequence.chords.find((chord) => chord.frets);
    const keepAnchor = anchorState && anchorState.sequence.tuning === sequence.tuning
      && first?.id === priorFirst?.id && first?.frets === priorFirst?.frets;
    const anchor = (keepAnchor ? anchorState.anchor : undefined) ?? sequenceHandPosition(sequence);
    const result = transposeSequence(sequence, semitones, mode, numFrets, anchor, handSpan);
    if (!result) {
      setFailedFor(sequence);
      return null;
    }
    setFailedFor(null);
    const firstChord = result.chords[0]
      ? formatChordSymbol(result.chords[0].spec, accidentalStyle)
      : '';
    return {
      result,
      anchor,
      semitones,
      nextTransposition: result.transposition ?? 0,
      mode,
      firstChord,
      missingCount: result.chords.filter((chord) => !chord.frets).length,
    };
  }

  function commit(pending: TransposePreview) {
    setFailedFor(null);
    setAnchorState({ sequence: pending.result, anchor: pending.anchor });
    onChange(pending.result);
  }

  const error = failedFor?.chords === sequence.chords
    ? t('chords.transposeShapeUnavailable')
    : '';

  return { preview, commit, error };
}
