import { useId, useMemo } from 'react';
import type {
  AccidentalStyle,
  BebopBluesVariantId,
  PentatonicVariantId,
  ScaleExplorerFamilyId,
  ScaleExplorerPrefs,
  SymmetricScaleId,
} from '../../domain/exercisePrefs';
import {
  BEBOP_BLUES_SCALES,
  type ChordToneChipSpec,
  PENTATONIC_SCALES,
  SCALE_FAMILIES,
  SYMMETRIC_SCALES,
  formatPitchClassName,
  formatSymmetricRootName,
  getSymmetricCollectionRoots,
} from '../../domain/scaleCatalog';
import { useI18n } from '../../i18n/useI18n';
import { SpellingSelect } from '../ui/SpellingSelect';
import { ExplorerRadioGroup, type RadioOption } from './ExplorerRadioGroup';
import styles from './FretboardExplorer.module.css';

interface PitchClassSelectProps {
  readonly label: string;
  readonly value: number;
  readonly accidentalStyle: AccidentalStyle;
  readonly pitchClasses?: readonly number[];
  readonly formatName?: (pc: number, style: AccidentalStyle) => string;
  readonly onChange: (pc: number) => void;
}

const CHROMATIC_PITCH_CLASSES = Array.from({ length: 12 }, (_, pc) => pc);

function PitchClassSelect({
  label,
  value,
  accidentalStyle,
  pitchClasses = CHROMATIC_PITCH_CLASSES,
  formatName = formatPitchClassName,
  onChange,
}: PitchClassSelectProps) {
  const selectId = useId();
  return (
    <label className={styles.selectField} htmlFor={selectId}>
      <span>{label}</span>
      <select id={selectId} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {pitchClasses.map((pc) => (
          <option key={pc} value={pc}>
            {formatName(pc, accidentalStyle)}
          </option>
        ))}
      </select>
    </label>
  );
}

interface AdvancedHarmonicControlsProps {
  readonly explorer: ScaleExplorerPrefs;
  readonly onUpdateExplorer: (patch: Partial<ScaleExplorerPrefs>) => void;
}

/**
 * Harmonic category controls for Advanced Scale Explorer:
 * Parent Key + Family Modes, Symmetric Collections, Pentatonics (+ Japanese), and Bebop & Blues.
 */
export function AdvancedHarmonicControls({
  explorer,
  onUpdateExplorer,
}: AdvancedHarmonicControlsProps) {
  const { t } = useI18n();
  const symmetricCount = SYMMETRIC_SCALES[explorer.symmetricVariant].distinctCollections;
  const activeSymmetricCollection = (explorer.symmetricCollection % symmetricCount) as 0 | 1 | 2;
  const isPentMajMin =
    explorer.pentatonicVariant === 'major' || explorer.pentatonicVariant === 'minor';

  const symmetricOptions = useMemo<readonly RadioOption<number>[]>(
    () =>
      Array.from({ length: symmetricCount }, (_, colIdx) => ({
        value: colIdx,
        label: `${t('explorer.collection')} ${colIdx + 1}`,
      })),
    [symmetricCount, t],
  );

  const relativeCenterOptions = useMemo<readonly RadioOption<'major' | 'minor'>[]>(
    () => [
      { value: 'major', label: t('explorer.relativeMajor') },
      { value: 'minor', label: t('explorer.relativeMinor') },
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
    <>
      <div className={styles.selectGrid}>
        {explorer.category === 'families' && (
          <>
            <PitchClassSelect
              label={t('explorer.parentKey')}
              value={explorer.parentRootPc}
              accidentalStyle={explorer.accidentalStyle}
              onChange={(parentRootPc) => onUpdateExplorer({ parentRootPc })}
            />

            <label className={styles.selectField}>
              <span>{t('explorer.family')}</span>
              <select
                value={explorer.family}
                onChange={(e) =>
                  onUpdateExplorer({ family: e.target.value as ScaleExplorerFamilyId })
                }
              >
                {(Object.keys(SCALE_FAMILIES) as ScaleExplorerFamilyId[]).map((famId) => (
                  <option key={famId} value={famId}>
                    {SCALE_FAMILIES[famId].label}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.selectField}>
              <span>{t('explorer.mode')}</span>
              <select
                value={explorer.modeDegree}
                onChange={(e) =>
                  onUpdateExplorer({
                    modeDegree: Number(e.target.value) as ScaleExplorerPrefs['modeDegree'],
                  })
                }
              >
                {SCALE_FAMILIES[explorer.family].modes.map((m) => (
                  <option key={m.degree} value={m.degree}>
                    {m.degree}. {m.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {explorer.category === 'symmetric' && (
          <>
            <label className={styles.selectField}>
              <span>{t('tools.scale')}</span>
              <select
                value={explorer.symmetricVariant}
                onChange={(e) =>
                  onUpdateExplorer({
                    symmetricVariant: e.target.value as SymmetricScaleId,
                    symmetricCollection: 0,
                    symmetricRootPc: undefined,
                  })
                }
              >
                {(Object.keys(SYMMETRIC_SCALES) as SymmetricScaleId[]).map((id) => (
                  <option key={id} value={id}>
                    {SYMMETRIC_SCALES[id].name} ({SYMMETRIC_SCALES[id].formula})
                  </option>
                ))}
              </select>
            </label>

            <PitchClassSelect
              label={t('fretboard.root')}
              value={explorer.symmetricRootPc ?? activeSymmetricCollection}
              pitchClasses={getSymmetricCollectionRoots(explorer.symmetricVariant, activeSymmetricCollection)}
              accidentalStyle={explorer.accidentalStyle}
              formatName={formatSymmetricRootName}
              onChange={(symmetricRootPc) => onUpdateExplorer({ symmetricRootPc })}
            />
          </>
        )}

        {explorer.category === 'pentatonic' && (
          <>
            <PitchClassSelect
              label={t('tools.key')}
              value={explorer.parentRootPc}
              accidentalStyle={explorer.accidentalStyle}
              onChange={(parentRootPc) => onUpdateExplorer({ parentRootPc })}
            />

            <label className={styles.selectField}>
              <span>{t('tools.scale')}</span>
              <select
                value={isPentMajMin ? 'major' : explorer.pentatonicVariant}
                onChange={(e) =>
                  onUpdateExplorer({
                    pentatonicVariant: e.target.value as PentatonicVariantId,
                  })
                }
              >
                <option value="major">
                  {t('explorer.relativeMajor')} / {t('explorer.relativeMinor')}
                </option>
                {(['ryukyu', 'inaka-bushi', 'iwato', 'kumoi'] as const).map((id) => (
                  <option key={id} value={id}>
                    {PENTATONIC_SCALES[id].name} ({PENTATONIC_SCALES[id].formula})
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {explorer.category === 'bebop-blues' && (
          <>
            <PitchClassSelect
              label={t('tools.key')}
              value={explorer.parentRootPc}
              accidentalStyle={explorer.accidentalStyle}
              onChange={(parentRootPc) => onUpdateExplorer({ parentRootPc })}
            />

            <label className={styles.selectField}>
              <span>{t('tools.scale')}</span>
              <select
                value={explorer.bebopVariant}
                onChange={(e) =>
                  onUpdateExplorer({ bebopVariant: e.target.value as BebopBluesVariantId })
                }
              >
                {(Object.keys(BEBOP_BLUES_SCALES) as BebopBluesVariantId[]).map((id) => (
                  <option key={id} value={id}>
                    {BEBOP_BLUES_SCALES[id].name} ({BEBOP_BLUES_SCALES[id].formula})
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        <SpellingSelect
          className={styles.selectField}
          value={explorer.accidentalStyle}
          onChange={(accidentalStyle) => onUpdateExplorer({ accidentalStyle })}
        />
      </div>

      <div className={styles.controlBar}>
        {explorer.category === 'symmetric' && (
          <ExplorerRadioGroup<number>
            ariaLabel={t('explorer.collection')}
            options={symmetricOptions}
            value={activeSymmetricCollection}
            onChange={(colIdx) =>
              onUpdateExplorer({
                symmetricCollection: colIdx as 0 | 1 | 2,
                symmetricRootPc: undefined,
              })
            }
          />
        )}

        {explorer.category === 'pentatonic' && isPentMajMin && (
          <ExplorerRadioGroup<'major' | 'minor'>
            ariaLabel={t('explorer.relativeCenter')}
            options={relativeCenterOptions}
            value={explorer.pentatonicRelativeMinor ? 'minor' : 'major'}
            onChange={(next) =>
              onUpdateExplorer({
                pentatonicRelativeMinor: next === 'minor',
              })
            }
          />
        )}

        <ExplorerRadioGroup<'notes' | 'intervals'>
          ariaLabel={t('bass.drill.dotDisplayLabel')}
          options={labelModeOptions}
          value={explorer.labelMode}
          onChange={(labelMode) => onUpdateExplorer({ labelMode })}
        />
      </div>
    </>
  );
}

interface ChordToneOverlayBarProps {
  readonly chips: readonly ChordToneChipSpec[];
  readonly highlightedDegrees: readonly string[];
  readonly onChangeDegrees: (next: readonly string[]) => void;
}

/**
 * Arbitrary chord-tone & extension degree chips (`1..13`) overlaid on top of faint scale tones.
 */
export function ChordToneOverlayBar({
  chips,
  highlightedDegrees,
  onChangeDegrees,
}: ChordToneOverlayBarProps) {
  const { t } = useI18n();

  const toggleDegree = (id: string) => {
    const exists = highlightedDegrees.includes(id);
    const next = exists
      ? highlightedDegrees.filter((d) => d !== id)
      : [...highlightedDegrees, id];
    onChangeDegrees(next);
  };

  return (
    <div className={styles.overlaySection}>
      <div className={styles.overlayHeader}>
        <span className={styles.overlayLabel}>{t('explorer.chordTones')}</span>
        <button
          type="button"
          aria-pressed={highlightedDegrees.length === 0}
          className={`${styles.chip} ${highlightedDegrees.length === 0 ? styles.chipOn : ''}`}
          onClick={() => onChangeDegrees([])}
        >
          {t('explorer.showAllScale')}
        </button>
      </div>
      <div className={styles.degreeChips} role="group" aria-label={t('explorer.chordTones')}>
        {chips.map((chip) => {
          const active = highlightedDegrees.includes(chip.id);
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              className={`${styles.degreeChip} ${active ? styles.degreeChipOn : ''}`}
              onClick={() => toggleDegree(chip.id)}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
