import { useMemo } from 'react';
import type { BassPatternsPrefs, ScaleExplorerCategoryId } from '../../domain/exercisePrefs';
import {
  buildHarmonicFromExplorerPrefs,
  buildMaskFromPrefs,
} from '../../domain/fretboardExplorerHelpers';
import {
  computePositionFretWindow,
  createUnifiedFretNoteGetter,
  type ToneOverlaySpec,
} from '../../domain/fretboardModel';
import type { PositionMaskKind, PracticeProfileId } from '../../domain/modes/types';
import { NOTES, SCALE_DEFINITIONS } from '../../domain/music';
import {
  legacyScaleToHarmonicSelection,
  resolveChordToneControls,
  resolveHarmonicCollection,
  type HarmonicSelection,
} from '../../domain/scaleCatalog';
import { formatTuningSummary } from '../../domain/tuning';
import type { ScaleType } from '../../domain/types';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Card, SegmentedControl } from '../ui/Primitives';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { AdvancedHarmonicControls, ChordToneOverlayBar } from './AdvancedExplorerControls';
import { ClassicCagedExplorer } from './ClassicCagedExplorer';
import { ExplorerRadioGroup, type RadioOption } from './ExplorerRadioGroup';
import { Fretboard } from './Fretboard';
import styles from './FretboardExplorer.module.css';

const MASK_LABEL_KEYS: Readonly<Record<PositionMaskKind, TranslationKey>> = {
  'full-neck': 'explorer.mask.fullNeck',
  caged: 'tools.cagedFretboard',
  '3nps': 'explorer.mask.3nps',
  berklee: 'explorer.mask.berklee',
  horizontal: 'explorer.mask.horizontal',
  'bass-cell': 'explorer.mask.bassCell',
  'fret-range': 'explorer.mask.fretRange',
};

/**
 * Unified Fretboard Explorer backed by the 3-layer fretboard engine.
 * Adapts cleanly across Classic Guitar (CAGED), Advanced Guitar (Scale Explorer),
 * Classic Bass (Bass Patterns), and Advanced Bass (Scale Explorer + Bass Positions).
 */
export function FretboardExplorer({ profile }: { profile?: PracticeProfileId }) {
  const { t } = useI18n();
  const { data, updateExercisePrefs } = usePractice();
  const mode = useWorkspaceMode(profile);
  const tuning = data.guitarTuning;
  const numFrets = mode.effectiveFretCount;
  const gaugeOffset = mode.instrument.stringGaugeOffset;
  const leftHanded = data.leftHandedMode === true;

  const isClassicGuitar =
    mode.state.instrument === 'guitar' && !mode.profile.enableExtendedScaleFamilies;
  const isAdvanced = mode.profile.enableExtendedScaleFamilies;

  const tools = data.exercisePrefs.tools;
  const explorer = data.exercisePrefs.scaleExplorer;
  const bassPrefs = data.exercisePrefs.bassPatterns;

  const activeHarmonic = useMemo<HarmonicSelection>(() => {
    if (isAdvanced) return buildHarmonicFromExplorerPrefs(explorer);
    return legacyScaleToHarmonicSelection(bassPrefs.keyIndex, bassPrefs.scaleType);
  }, [isAdvanced, explorer, bassPrefs.keyIndex, bassPrefs.scaleType]);

  const activeMaskKind: PositionMaskKind = useMemo(() => {
    const candidate = isAdvanced ? explorer.positionMask : bassPrefs.patternKind;
    return mode.availablePositionMasks.includes(candidate)
      ? candidate
      : (mode.availablePositionMasks[0] ?? 'full-neck');
  }, [isAdvanced, explorer.positionMask, bassPrefs.patternKind, mode.availablePositionMasks]);

  const activePositionIndex = isAdvanced ? explorer.positionIndex : bassPrefs.positionIndex;
  const activeFretMin = isAdvanced ? explorer.fretMin : bassPrefs.fretMin;
  const activeFretMax = isAdvanced ? explorer.fretMax : bassPrefs.fretMax;

  const activeMask = useMemo(
    () =>
      buildMaskFromPrefs(
        activeMaskKind,
        activePositionIndex,
        activeFretMin,
        activeFretMax,
        tuning.stringCount,
      ),
    [activeMaskKind, activePositionIndex, activeFretMin, activeFretMax, tuning.stringCount],
  );

  const activeCollection = useMemo(
    () => resolveHarmonicCollection(activeHarmonic, isAdvanced ? explorer.accidentalStyle : 'auto'),
    [activeHarmonic, isAdvanced, explorer.accidentalStyle],
  );

  const { chips, highlightedDegrees } = useMemo(
    () => resolveChordToneControls(activeCollection, explorer.highlightedDegrees),
    [activeCollection, explorer.highlightedDegrees],
  );

  const activeOverlay = useMemo<ToneOverlaySpec>(() => {
    if (isAdvanced) {
      return { kind: 'chord-tones', highlightedDegrees };
    }
    return {
      kind: 'bass-guide',
      showRoot5thOctave: true,
      showGuideTones: bassPrefs.showGuideTones,
    };
  }, [isAdvanced, highlightedDegrees, bassPrefs.showGuideTones]);

  const unifiedGetNote = useMemo(
    () =>
      createUnifiedFretNoteGetter({
        harmonic: activeHarmonic,
        mask: activeMask,
        overlay: activeOverlay,
        labelMode: isAdvanced ? explorer.labelMode : bassPrefs.labelMode,
        accidentalStyle: isAdvanced ? explorer.accidentalStyle : 'auto',
        tuning,
        numFrets,
      }),
    [
      activeHarmonic,
      activeMask,
      activeOverlay,
      isAdvanced,
      explorer.labelMode,
      explorer.accidentalStyle,
      bassPrefs.labelMode,
      tuning,
      numFrets,
    ],
  );

  const unifiedFretWindow = useMemo(
    () => computePositionFretWindow(activeCollection, activeMask, tuning, numFrets),
    [activeCollection, activeMask, tuning, numFrets],
  );

  const unifiedFocusFret = useMemo(() => {
    if (!unifiedFretWindow) return 5;
    return Math.round((unifiedFretWindow[0] + unifiedFretWindow[1]) / 2);
  }, [unifiedFretWindow]);

  const maskOptions = useMemo<readonly RadioOption<PositionMaskKind>[]>(
    () =>
      mode.availablePositionMasks.map((maskKind) => ({
        value: maskKind,
        label: t(MASK_LABEL_KEYS[maskKind]),
      })),
    [mode.availablePositionMasks, t],
  );

  const showPositionIndex =
    activeMaskKind === '3nps' ||
    activeMaskKind === 'berklee' ||
    activeMaskKind === 'bass-cell' ||
    activeMaskKind === 'horizontal';
  const positionMax =
    activeMaskKind === 'horizontal'
      ? Math.max(1, tuning.stringCount - 1)
      : Math.max(1, activeCollection.pitchClasses.length);

  const positionIndexOptions = useMemo<readonly RadioOption<number>[]>(
    () => Array.from({ length: positionMax }, (_, idx) => ({ value: idx, label: String(idx + 1) })),
    [positionMax],
  );

  if (isClassicGuitar) {
    return (
      <ClassicCagedExplorer
        tools={tools}
        tuning={tuning}
        numFrets={numFrets}
        gaugeOffset={gaugeOffset}
        leftHanded={leftHanded}
        onUpdateTools={(patch) => updateExercisePrefs('tools', patch)}
      />
    );
  }

  const handleMaskChange = (maskKind: PositionMaskKind) => {
    if (isAdvanced) {
      updateExercisePrefs('scaleExplorer', { positionMask: maskKind });
    } else if (maskKind !== 'caged') {
      updateExercisePrefs('bassPatterns', {
        patternKind: maskKind as BassPatternsPrefs['patternKind'],
      });
    }
  };

  const handleFretRangeChange = (patch: { fretMin?: number; fretMax?: number }) => {
    updateExercisePrefs(isAdvanced ? 'scaleExplorer' : 'bassPatterns', patch);
  };

  const positionSummaryLabel = t(MASK_LABEL_KEYS[activeMaskKind]);
  const disclosureHint = isAdvanced
    ? `${positionSummaryLabel}${highlightedDegrees.length > 0 ? ` · ${highlightedDegrees.join(' ')}` : ''}`
    : positionSummaryLabel;

  return (
    <Card className={styles.explorerCard}>
      <div className={styles.explorerTop}>
        <div className={styles.titleBlock}>
          <h2 className={styles.explorerTitle}>
            <span>{activeCollection.displayTitle}</span>
            {activeCollection.parentTitle && (
              <span className={styles.parentBadge}>{activeCollection.parentTitle}</span>
            )}
          </h2>
          <p className={styles.explorerSub}>
            {activeCollection.formula} · {formatTuningSummary(tuning)} ·{' '}
            {t('tools.fretsCount', { count: numFrets })}
          </p>
        </div>

        {isAdvanced && (
          <div className={styles.desktopCategoryWrap}>
            <SegmentedControl<ScaleExplorerCategoryId>
              ariaLabel={t('tools.scaleExplorer')}
              value={explorer.category}
              onChange={(category) => updateExercisePrefs('scaleExplorer', { category })}
              options={[
                { value: 'families', label: t('explorer.cat.families') },
                { value: 'symmetric', label: t('explorer.cat.symmetric') },
                { value: 'pentatonic', label: t('explorer.cat.pentatonic') },
                { value: 'bebop-blues', label: t('explorer.cat.bebopBlues') },
              ]}
            />
          </div>
        )}
      </div>

      <MobileDisclosure
        label="Scale & Position"
        summaryHint={disclosureHint}
        icon="tune"
      >
        <div className={styles.mobileControlsStack}>
          {isAdvanced && (
            <div className={styles.mobileCategoryWrap}>
              <SegmentedControl<ScaleExplorerCategoryId>
                ariaLabel={t('tools.scaleExplorer')}
                value={explorer.category}
                onChange={(category) => updateExercisePrefs('scaleExplorer', { category })}
                options={[
                  { value: 'families', label: t('explorer.cat.families') },
                  { value: 'symmetric', label: t('explorer.cat.symmetric') },
                  { value: 'pentatonic', label: t('explorer.cat.pentatonic') },
                  { value: 'bebop-blues', label: t('explorer.cat.bebopBlues') },
                ]}
              />
            </div>
          )}

          <div className={styles.controlBar}>
            {isAdvanced ? (
              <AdvancedHarmonicControls
                explorer={explorer}
                onUpdateExplorer={(patch) => updateExercisePrefs('scaleExplorer', patch)}
              />
            ) : (
              <>
                <label className={styles.selectField}>
                  <span>{t('tools.key')}</span>
                  <select
                    value={bassPrefs.keyIndex}
                    onChange={(e) =>
                      updateExercisePrefs('bassPatterns', { keyIndex: Number(e.target.value) })
                    }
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
                    value={bassPrefs.scaleType}
                    onChange={(e) =>
                      updateExercisePrefs('bassPatterns', { scaleType: e.target.value as ScaleType })
                    }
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
                  aria-pressed={bassPrefs.labelMode === 'intervals'}
                  className={`${styles.chip} ${bassPrefs.labelMode === 'intervals' ? styles.chipOn : ''}`}
                  onClick={() =>
                    updateExercisePrefs('bassPatterns', {
                      labelMode: bassPrefs.labelMode === 'notes' ? 'intervals' : 'notes',
                    })
                  }
                >
                  {bassPrefs.labelMode === 'notes' ? t('tools.notes') : t('tools.intervals')}
                </button>

                <button
                  type="button"
                  aria-pressed={bassPrefs.showGuideTones}
                  className={`${styles.chip} ${bassPrefs.showGuideTones ? styles.chipOn : ''}`}
                  onClick={() =>
                    updateExercisePrefs('bassPatterns', { showGuideTones: !bassPrefs.showGuideTones })
                  }
                >
                  {t('explorer.bassGuideTones')}
                </button>
              </>
            )}
          </div>

          <div className={styles.controlBar}>
            <ExplorerRadioGroup<PositionMaskKind>
              ariaLabel={t('explorer.position')}
              options={maskOptions}
              value={activeMaskKind}
              onChange={handleMaskChange}
            />

            {showPositionIndex && (
              <ExplorerRadioGroup<number>
                ariaLabel={`${t('explorer.position')} #`}
                options={positionIndexOptions}
                value={activePositionIndex % positionMax}
                onChange={(positionIndex) =>
                  updateExercisePrefs(isAdvanced ? 'scaleExplorer' : 'bassPatterns', { positionIndex })
                }
              />
            )}

            {activeMaskKind === 'fret-range' && (
              <div className={styles.rangeInputs}>
                <select
                  aria-label={`${t('explorer.mask.fretRange')} (min)`}
                  value={activeFretMin}
                  onChange={(e) => handleFretRangeChange({ fretMin: Number(e.target.value) })}
                >
                  {Array.from({ length: 21 }, (_, f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <span>–</span>
                <select
                  aria-label={`${t('explorer.mask.fretRange')} (max)`}
                  value={activeFretMax}
                  onChange={(e) => handleFretRangeChange({ fretMax: Number(e.target.value) })}
                >
                  {Array.from({ length: 22 }, (_, i) => i + 3).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {isAdvanced && (
            <ChordToneOverlayBar
              chips={chips}
              highlightedDegrees={highlightedDegrees}
              onChangeDegrees={(degrees) =>
                updateExercisePrefs('scaleExplorer', { highlightedDegrees: degrees })
              }
            />
          )}
        </div>
      </MobileDisclosure>

      <Fretboard
        getNote={unifiedGetNote}
        tuning={tuning}
        numFrets={numFrets}
        gaugeOffset={gaugeOffset}
        focusFret={unifiedFocusFret}
        activeFretWindow={unifiedFretWindow}
        ariaLabel={`${activeCollection.displayTitle} fretboard`}
        leftHanded={leftHanded}
      />

      <div className={styles.tierLegend} aria-label={t('explorer.chordTones')}>
        <span className={styles.legendItem}>
          <span className={`${styles.legendDot} ${styles.legendRoot}`} aria-hidden="true" />
          <span>1</span>
        </span>
        {isAdvanced ? (
          <>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendHighlight}`} aria-hidden="true" />
              <span>{t('explorer.chordTones')}</span>
            </span>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendDimmed}`} aria-hidden="true" />
              <span>{t('explorer.showAllScale')}</span>
            </span>
          </>
        ) : (
          <>
            <span className={styles.legendItem}>
              <span className={`${styles.legendDot} ${styles.legendAccent}`} aria-hidden="true" />
              <span>{t('explorer.bassRoot5th')}</span>
            </span>
            {bassPrefs.showGuideTones && (
              <span className={styles.legendItem}>
                <span className={`${styles.legendDot} ${styles.legendHighlight}`} aria-hidden="true" />
                <span>{t('explorer.bassGuideTones')}</span>
              </span>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
