import { memo, type ReactNode } from 'react';
import {
  BASS_SCALE_OPTIONS,
  type BassExerciseSettings,
  type BassTrainerId,
} from '../../domain/bassExerciseSettings';
import { NOTES } from '../../domain/music';
import type { ScaleType } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { useBassExerciseOptions } from '../bass/useBassExerciseOptions';
import styles from '../bass/BassDrillPanel.module.css';

interface BassExerciseFieldsProps {
  readonly trainer: BassTrainerId;
  readonly value: BassExerciseSettings;
  readonly onChange: (next: BassExerciseSettings) => void;
}

export function BassExerciseFields(props: BassExerciseFieldsProps) {
  const options = useBassExerciseOptions(props.trainer, props.value);
  return <BassExerciseControls {...props} options={options} />;
}

function choices<T extends string | number | null>(
  label: string,
  items: readonly { id: T; name: string }[],
  selected: T,
  onSelect: (id: T) => void,
) {
  return (
    <div className={styles.chipCluster} role="group" aria-label={label}>
      {items.map(({ id, name }) => (
        <button
          key={id ?? 'all'}
          type="button"
          className={`${styles.chipBtn} ${selected === id ? styles.chipBtnActive : ''}`}
          aria-pressed={selected === id}
          onClick={() => onSelect(id)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export const BassExerciseControls = memo(function BassExerciseControls({
  trainer, value, onChange, options, children, status,
}: BassExerciseFieldsProps & {
  readonly options: ReturnType<typeof useBassExerciseOptions>;
  readonly children?: ReactNode;
  readonly status?: ReactNode;
}) {
  const { t } = useI18n();
  const {
    catalog, activeSpec, stringLabels, effectiveStringIdx, npsBase, berklee,
    effectiveOctaveOffset, effectiveBerkleePos, isScaleNeckMode, supportsFingering,
  } = options;
  const update = (patch: Partial<BassExerciseSettings>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className={styles.topRow}>
        {!isScaleNeckMode && choices<BassExerciseSettings['selectedId']>(
          t(trainer === 'bass-patterns' ? 'exercises.tab.bassPatterns' : 'exercises.tab.bassArpeggios'),
          catalog,
          activeSpec.id,
          (selectedId) => update({ selectedId }),
        )}
        {berklee && choices<number | null>(
          t('bass.drill.positionGroup'),
          [
            { id: null, name: t('bass.drill.allPositions') },
            ...berklee.positions.map(({ index, anchorFret, endFret }) => ({
              id: index, name: t('bass.drill.positionChip', { index, start: anchorFret, end: endFret }),
            })),
          ],
          effectiveBerkleePos,
          (berkleePosition) => update({ berkleePosition }),
        )}
        {trainer === 'bass-horizontal' && (
          <div className={styles.chipCluster}>
            <span className={styles.inlineLabel}>{t('bass.drill.stringLabel')}</span>
            {choices(
              t('bass.drill.stringGroup'),
              stringLabels.map((name, id) => ({ id, name })),
              effectiveStringIdx,
              (stringIndex) => update({ stringIndex }),
            )}
          </div>
        )}
        {npsBase && choices<0 | 1>(
          t('bass.drill.octaveGroup'),
          [
            { id: 0, name: t('bass.drill.octaveLow') },
            ...(npsBase.canShiftUp ? [{ id: 1 as const, name: t('bass.drill.octaveHigh') }] : []),
          ],
          effectiveOctaveOffset,
          (octaveOffset) => update({ octaveOffset }),
        )}
        {children}
      </div>
      <div className={styles.subControlRow}>
        <div className={styles.inlineControls}>
          <div className={styles.selectGrid}>
            <label className={styles.selectPair}>
              <span className={styles.inlineLabel}>{t('fretboard.root')}</span>
              <select
                className={styles.compactSelect}
                value={value.rootIndex}
                onChange={(event) => update({ rootIndex: Number(event.target.value) })}
              >
                {NOTES.map((note, idx) => <option key={note} value={idx}>{note}</option>)}
              </select>
            </label>
            {isScaleNeckMode && (
              <label className={styles.selectPair}>
                <span className={styles.inlineLabel}>{t('bass.drill.scaleLabel')}</span>
                <select
                  className={styles.compactSelect}
                  value={value.scaleType}
                  onChange={(event) => update({ scaleType: event.target.value as ScaleType })}
                >
                  {BASS_SCALE_OPTIONS.map((scale) => (
                    <option key={scale} value={scale}>{t(`builder.scale.${scale}`)}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {supportsFingering && choices<BassExerciseSettings['dotLabelMode']>(
            t('bass.drill.dotDisplayLabel'),
            [
              { id: 'intervals', name: t('bass.drill.showIntervals') },
              { id: 'fingering', name: t('bass.drill.showFingering') },
            ],
            value.dotLabelMode,
            (dotLabelMode) => update({ dotLabelMode }),
          )}
          <div className={styles.toggleRow}>
            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={value.showGuideTones}
                onChange={(event) => update({ showGuideTones: event.target.checked })}
              />
              <span>{t('bass.drill.highlight')}</span>
            </label>
            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={value.autoAdvance}
                onChange={(event) => update({ autoAdvance: event.target.checked })}
              />
              <span>{t('common.loop')}</span>
            </label>
          </div>
        </div>
        {status}
      </div>
    </>
  );
});
