import { useSavedTunings } from '../../state/practiceContext';
import { useMemo } from 'react';
import { createCagedNoteGetter, getShapeFocusFret } from '../../domain/caged';
import type { ToolsPreferences } from '../../domain/exercisePrefs';
import { NOTES, SCALE_DEFINITIONS, SHAPES, formatScaleTitle } from '../../domain/music';
import { formatTuningSummary, type GuitarTuningConfig } from '../../domain/tuning';
import type { CagedShape, ScaleType } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { Card } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { ExplorerRadioGroup, type RadioOption } from './ExplorerRadioGroup';
import { Fretboard, FretboardLegend } from './Fretboard';
import styles from './FretboardExplorer.module.css';

interface ClassicCagedExplorerProps {
  readonly tools: ToolsPreferences;
  readonly tuning: GuitarTuningConfig;
  readonly numFrets: number;
  readonly gaugeOffset: number;
  readonly leftHanded: boolean;
  readonly onUpdateTools: (patch: Partial<ToolsPreferences>) => void;
}

/**
 * Classic Guitar CAGED fretboard explorer view.
 */
export function ClassicCagedExplorer({
  tools,
  tuning,
  numFrets,
  gaugeOffset,
  leftHanded,
  onUpdateTools,
}: ClassicCagedExplorerProps) {
  const savedTunings = useSavedTunings();
  const { t } = useI18n();

  const cagedGetNote = useMemo(
    () =>
      createCagedNoteGetter({
        keyIndex: tools.cagedKeyIndex,
        scaleType: tools.cagedScaleType,
        shape: tools.cagedShape,
        labelMode: tools.cagedLabelMode,
        showPentatonic: tools.cagedShowPentatonic,
        showChord: tools.cagedShowChord,
        showBluesNote: tools.cagedShowBluesNote,
        tuning,
      }),
    [
      tools.cagedKeyIndex,
      tools.cagedScaleType,
      tools.cagedShape,
      tools.cagedLabelMode,
      tools.cagedShowPentatonic,
      tools.cagedShowChord,
      tools.cagedShowBluesNote,
      tuning,
    ],
  );

  const cagedFocusFret = useMemo(
    () => getShapeFocusFret(tools.cagedShape, tools.cagedKeyIndex, tools.cagedScaleType),
    [tools.cagedShape, tools.cagedKeyIndex, tools.cagedScaleType],
  );

  const shapeOptions = useMemo<readonly RadioOption<CagedShape | 'ALL'>[]>(
    () => [
      { value: 'ALL', label: t('common.all') },
      ...SHAPES.map((s) => ({ value: s as CagedShape | 'ALL', label: s })),
    ],
    [t],
  );

  const labelModeOptions = useMemo<readonly RadioOption<'notes' | 'intervals'>[]>(
    () => [
      { value: 'notes', label: t('tools.notes') },
      { value: 'intervals', label: t('tools.intervals') },
    ],
    [t],
  );

  return (
    <Card className={styles.explorerCard}>
      <div className={styles.explorerTop}>
        <div className={styles.titleBlock}>
          <h2 className={styles.explorerTitle}>
            {formatScaleTitle(tools.cagedKeyIndex, tools.cagedScaleType)} ·{' '}
            <span className={styles.accent}>
              {tools.cagedShape === 'ALL'
                ? t('tools.fullNeck')
                : t('tools.shapeLabel', { shape: tools.cagedShape })}
            </span>
          </h2>
          <p className={styles.explorerSub}>
            {formatTuningSummary(tuning, savedTunings)} · {t('tools.fretsCount', { count: numFrets })}
          </p>
        </div>

        <ExplorerRadioGroup<CagedShape | 'ALL'>
          ariaLabel={t('tools.cagedFretboard')}
          options={shapeOptions}
          value={tools.cagedShape}
          onChange={(cagedShape) => onUpdateTools({ cagedShape })}
        />
      </div>

      <MobileDisclosure
        label={t('explorer.cagedOptions')}
        summaryHint={formatScaleTitle(tools.cagedKeyIndex, tools.cagedScaleType)}
        icon="tune"
      >
        <div className={styles.mobileControlsStack}>
          <div className={styles.selectGrid}>
            <label className={styles.selectField}>
              <span>{t('tools.key')}</span>
              <select
                value={tools.cagedKeyIndex}
                onChange={(e) => onUpdateTools({ cagedKeyIndex: Number(e.target.value) })}
              >
                {NOTES.map((note, idx) => (
                  <option key={note} value={idx}>
                    {note}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.selectField}>
              <span>{t('tools.scale')}</span>
              <select
                value={tools.cagedScaleType}
                onChange={(e) => onUpdateTools({ cagedScaleType: e.target.value as ScaleType })}
              >
                {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                  <option key={key} value={key}>
                    {SCALE_DEFINITIONS[key].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.controlBar}>
            <ExplorerRadioGroup<'notes' | 'intervals'>
              ariaLabel={t('bass.drill.dotDisplayLabel')}
              options={labelModeOptions}
              value={tools.cagedLabelMode}
              onChange={(cagedLabelMode) => onUpdateTools({ cagedLabelMode })}
            />
            <button
              type="button"
              aria-pressed={tools.cagedShowPentatonic}
              className={`${styles.chip} ${tools.cagedShowPentatonic ? styles.chipOn : ''}`}
              onClick={() => onUpdateTools({ cagedShowPentatonic: !tools.cagedShowPentatonic })}
            >
              {t('tools.pentatonic')}
            </button>
            <button
              type="button"
              aria-pressed={tools.cagedShowChord}
              className={`${styles.chip} ${tools.cagedShowChord ? styles.chipOn : ''}`}
              onClick={() => onUpdateTools({ cagedShowChord: !tools.cagedShowChord })}
            >
              {t('tools.triads')}
            </button>
            <button
              type="button"
              aria-pressed={tools.cagedShowBluesNote}
              className={`${styles.chip} ${tools.cagedShowBluesNote ? styles.chipOn : ''}`}
              onClick={() => onUpdateTools({ cagedShowBluesNote: !tools.cagedShowBluesNote })}
            >
              {t('tools.blueNote')}
            </button>
          </div>
        </div>
      </MobileDisclosure>

      <Fretboard
        getNote={cagedGetNote}
        tuning={tuning}
        numFrets={numFrets}
        gaugeOffset={gaugeOffset}
        focusFret={cagedFocusFret}
        ariaLabel={`${formatScaleTitle(tools.cagedKeyIndex, tools.cagedScaleType)} ${tools.cagedShape} fretboard`}
        leftHanded={leftHanded}
      />

      <FretboardLegend
        showPentatonic={tools.cagedShowPentatonic}
        showChord={tools.cagedShowChord}
        showBluesNote={tools.cagedShowBluesNote}
      />
    </Card>
  );
}
