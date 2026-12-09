import { useMemo } from 'react';
import type { CagedShape, ScaleType } from '../domain/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES, formatScaleTitle } from '../domain/music';
import { formatTuningSummary } from '../domain/tuning';
import { createCagedNoteGetter, getShapeFocusFret } from '../domain/caged';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { Card, SegmentedControl } from '../components/ui/Primitives';
import { Fretboard, FretboardLegend } from '../components/fretboard/Fretboard';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { ChromaticTuner } from '../components/tuner/ChromaticTuner';
import styles from './ToolsPage.module.css';

export default function ToolsPage() {
  const { t } = useI18n();
  const { data, setMetronomeSound, setMetronomeSubdivision, updateExercisePrefs } = usePractice();
  const tools = data.exercisePrefs.tools;

  const activeTool = tools.activeTool;
  const keyIndex = tools.cagedKeyIndex;
  const scaleType = tools.cagedScaleType;
  const shape = tools.cagedShape;
  const labelMode = tools.cagedLabelMode;
  const showPentatonic = tools.cagedShowPentatonic;
  const showChord = tools.cagedShowChord;
  const showBluesNote = tools.cagedShowBluesNote;
  const bpm = tools.metronomeBpm;
  const beatsPerBar = tools.metronomeBeatsPerBar;
  const subdivision = data.metronomeSubdivision;

  const getNote = useMemo(
    () =>
      createCagedNoteGetter({
        keyIndex,
        scaleType,
        shape,
        labelMode,
        showPentatonic,
        showChord,
        showBluesNote,
        tuning: data.guitarTuning,
      }),
    [keyIndex, scaleType, shape, labelMode, showPentatonic, showChord, showBluesNote, data.guitarTuning],
  );

  const focusFret = useMemo(() => getShapeFocusFret(shape, keyIndex, scaleType), [shape, keyIndex, scaleType]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>{t('tools.kicker')}</span>
          <h1 className={styles.title}>{t('tools.title')}</h1>
        </div>

        <SegmentedControl
          ariaLabel={t('tools.title')}
          value={activeTool}
          onChange={(nextTool) => updateExercisePrefs('tools', { activeTool: nextTool })}
          options={[
            { value: 'fretboard', label: t('tools.cagedFretboard') },
            { value: 'metronome', label: t('tools.metronome') },
            { value: 'tuner', label: t('tools.tuner') },
          ]}
        />
      </header>

      {activeTool === 'fretboard' && (
        <Card className={styles.explorerCard}>
          <div className={styles.explorerTop}>
            <div>
              <h2 className={styles.explorerTitle}>
                {formatScaleTitle(keyIndex, scaleType)} ·{' '}
                <span className={styles.accent}>
                  {shape === 'ALL' ? t('tools.fullNeck') : t('tools.shapeLabel', { shape })}
                </span>
              </h2>
              <p className={styles.explorerSub}>
                {formatTuningSummary(data.guitarTuning)} · {t('tools.frets22')}
              </p>
            </div>

            <div className={styles.shapeBar} role="radiogroup" aria-label={t('tools.cagedFretboard')}>
              {(['ALL', ...SHAPES] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={shape === s}
                  className={`${styles.shapeBtn} ${shape === s ? styles.shapeActive : ''}`}
                  onClick={() => updateExercisePrefs('tools', { cagedShape: s as CagedShape | 'ALL' })}
                >
                  {s === 'ALL' ? t('common.all') : s}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.controlBar}>
            <label className={styles.selectField}>
              <span>{t('tools.key')}</span>
              <select
                value={keyIndex}
                onChange={(e) => updateExercisePrefs('tools', { cagedKeyIndex: Number(e.target.value) })}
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
                value={scaleType}
                onChange={(e) => updateExercisePrefs('tools', { cagedScaleType: e.target.value as ScaleType })}
              >
                {(Object.keys(SCALE_DEFINITIONS) as ScaleType[]).map((key) => (
                  <option key={key} value={key}>
                    {SCALE_DEFINITIONS[key].label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              aria-pressed={labelMode === 'intervals'}
              className={`${styles.chip} ${labelMode === 'intervals' ? styles.chipOn : ''}`}
              onClick={() =>
                updateExercisePrefs('tools', {
                  cagedLabelMode: labelMode === 'notes' ? 'intervals' : 'notes',
                })
              }
            >
              {labelMode === 'notes' ? t('tools.notes') : t('tools.intervals')}
            </button>
            <button
              type="button"
              aria-pressed={showPentatonic}
              className={`${styles.chip} ${showPentatonic ? styles.chipOn : ''}`}
              onClick={() => updateExercisePrefs('tools', { cagedShowPentatonic: !showPentatonic })}
            >
              {t('tools.pentatonic')}
            </button>
            <button
              type="button"
              aria-pressed={showChord}
              className={`${styles.chip} ${showChord ? styles.chipOn : ''}`}
              onClick={() => updateExercisePrefs('tools', { cagedShowChord: !showChord })}
            >
              {t('tools.triads')}
            </button>
            <button
              type="button"
              aria-pressed={showBluesNote}
              className={`${styles.chip} ${showBluesNote ? styles.chipOn : ''}`}
              onClick={() => updateExercisePrefs('tools', { cagedShowBluesNote: !showBluesNote })}
            >
              {t('tools.blueNote')}
            </button>
          </div>

          <Fretboard
            getNote={getNote}
            tuning={data.guitarTuning}
            focusFret={focusFret}
            ariaLabel={`${formatScaleTitle(keyIndex, scaleType)} ${shape} fretboard`}
            leftHanded={data.leftHandedMode === true}
          />

          <FretboardLegend showPentatonic={showPentatonic} showChord={showChord} showBluesNote={showBluesNote} />
        </Card>
      )}

      {activeTool === 'metronome' && (
        <div className={styles.centeredTool}>
          <MetronomeDeck
            bpm={bpm}
            subdivision={subdivision}
            beatsPerBar={beatsPerBar}
            soundType={data.metronomeSound}
            onBpmChange={(nextBpm) => updateExercisePrefs('tools', { metronomeBpm: nextBpm })}
            onSubdivisionChange={setMetronomeSubdivision}
            onSoundChange={setMetronomeSound}
            onBeatsPerBarChange={(nextBeats) =>
              updateExercisePrefs('tools', { metronomeBeatsPerBar: nextBeats })
            }
          />
        </div>
      )}

      {activeTool === 'tuner' && (
        <div className={styles.centeredTool}>
          <ChromaticTuner />
        </div>
      )}
    </div>
  );
}
