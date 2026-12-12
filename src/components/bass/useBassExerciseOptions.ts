import { useMemo } from 'react';
import { generate3NpsDrill } from '../../domain/bass3nps';
import { generateBassBerkleePositions } from '../../domain/bassBerklee';
import { BASS_ARPEGGIOS, BASS_PATTERNS, resolveBassDrillTuning } from '../../domain/bassCatalog';
import type { BassExerciseSettings, BassTrainerId } from '../../domain/bassExerciseSettings';
import { getTuningStringLabels } from '../../domain/tuning';
import { usePractice } from '../../state/store';

/** Resolve the same playable options for a saved study, a workout and live practice. */
export function useBassExerciseOptions(trainer: BassTrainerId, value: BassExerciseSettings) {
  const { data } = usePractice();
  const bassTuning = useMemo(() => resolveBassDrillTuning(data.guitarTuning), [data.guitarTuning]);
  const stringLabels = useMemo(() => getTuningStringLabels(bassTuning), [bassTuning]);
  const { rootIndex, scaleType, selectedId, stringIndex, octaveOffset, berkleePosition } = value;
  const catalog = trainer === 'bass-arpeggios' ? BASS_ARPEGGIOS : BASS_PATTERNS;
  const activeSpec = catalog.find((item) => item.id === selectedId) ?? catalog[0]!;
  const effectiveStringIdx = Math.min(bassTuning.stringCount - 1, stringIndex ?? bassTuning.stringCount - 1);
  const npsBase = useMemo(
    () => trainer === 'bass-3nps' ? generate3NpsDrill(rootIndex, scaleType, bassTuning, 0) : null,
    [trainer, rootIndex, scaleType, bassTuning],
  );
  const berklee = useMemo(
    () => trainer === 'bass-berklee' ? generateBassBerkleePositions(rootIndex, scaleType, bassTuning) : null,
    [trainer, rootIndex, scaleType, bassTuning],
  );
  return {
    bassTuning, stringLabels, catalog, activeSpec, effectiveStringIdx, npsBase, berklee,
    effectiveOctaveOffset: npsBase?.canShiftUp ? octaveOffset : 0,
    effectiveBerkleePos: berklee?.positions.find((p) => p.index === berkleePosition)?.index ?? null,
    isScaleNeckMode: trainer !== 'bass-patterns' && trainer !== 'bass-arpeggios',
    supportsFingering: trainer === 'bass-3nps' || trainer === 'bass-berklee',
  };
}
