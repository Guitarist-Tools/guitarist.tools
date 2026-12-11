import { useId } from 'react';
import type { ChordSequence } from '../../domain/chordSequence';
import { CHORD_NOTE_NAMES, formatChordSymbol, formatFretTab } from '../../domain/chordVoicings';
import { resolveHarmonicCollection } from '../../domain/scaleCatalog';
import { formatTuningShortName, type GuitarTuningConfig } from '../../domain/tuning';
import { useI18n } from '../../i18n/useI18n';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button } from '../ui/Primitives';
import styles from './ChordSequenceBar.module.css';

interface ChordSequenceBarProps {
  readonly sequence: ChordSequence;
  readonly activeIndex: number;
  readonly activeStepId: string | undefined;
  readonly onNameChange: (name: string) => void;
  readonly onKeyChange: (key: ChordSequence['key']) => void;
  readonly onTuningChange: (tuning: GuitarTuningConfig) => void;
  readonly onSelectStep: (id: string) => void;
  readonly onAddStep: () => void;
  readonly onMoveStep: (offset: number) => void;
  readonly onRemoveStep: () => void;
}

/** Displays sequence metadata controls (name, optional key, tuning) and ordered chord steps. */
export function ChordSequenceBar({
  sequence,
  activeIndex,
  activeStepId,
  onNameChange,
  onKeyChange,
  onTuningChange,
  onSelectStep,
  onAddStep,
  onMoveStep,
  onRemoveStep,
}: ChordSequenceBarProps) {
  const { t } = useI18n();
  const nameId = useId();
  const keyId = useId();
  const sequenceKey = sequence.key;
  const keySummary = sequenceKey
    ? `${CHORD_NOTE_NAMES[sequenceKey.rootPc] ?? ''} ${sequenceKey.mode === 'minor' ? t('chords.minor') : t('chords.major')}`
    : null;
  const settingsHint = [
    sequence.name.trim() || t('chords.untitled'),
    keySummary,
    formatTuningShortName(sequence.tuning),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className={styles.sequence} aria-label={t('chords.sequence')}>
      <MobileDisclosure
        label={t('chords.sequence')}
        summaryHint={settingsHint}
        icon="tune"
      >
        <div className={styles.settings}>
          <label className={styles.name} htmlFor={nameId}>
            <span>{t('chords.sequence')}</span>
            <input
              id={nameId}
              type="text"
              value={sequence.name}
              onChange={(event) => onNameChange(event.target.value)}
            />
          </label>
          <div className={styles.field}>
            <label htmlFor={keyId}>{t('chords.key')}</label>
            <div className={styles.key}>
              <select
                id={keyId}
                value={sequenceKey?.rootPc ?? ''}
                onChange={(event) => {
                  const root = event.target.value;
                  onKeyChange(root === '' ? null : { rootPc: Number(root), mode: sequenceKey?.mode ?? 'major' });
                }}
              >
                <option value="">{t('chords.noFixedKey')}</option>
                {CHORD_NOTE_NAMES.map((note, pc) => (
                  <option key={pc} value={pc}>{note}</option>
                ))}
              </select>
              {sequenceKey && (
                <select
                  aria-label={t('chords.tonality')}
                  value={sequenceKey.mode}
                  onChange={(event) =>
                    onKeyChange({ ...sequenceKey, mode: event.target.value === 'minor' ? 'minor' : 'major' })
                  }
                >
                  <option value="major">{t('chords.major')}</option>
                  <option value="minor">{t('chords.minor')}</option>
                </select>
              )}
            </div>
          </div>
          <div className={styles.field}>
            <span>{t('chords.tuning')}</span>
            <TabTuningControl
              value={sequence.tuning}
              tuningLabel={t('chords.tuning')}
              onChange={onTuningChange}
            />
          </div>
        </div>
      </MobileDisclosure>

      <ol className={styles.steps} role="list" aria-label={t('chords.sequence')}>
        {sequence.chords.map((item, i) => (
          <li key={item.id}>
            <button
              type="button"
              className={styles.step}
              aria-current={item.id === activeStepId ? 'step' : undefined}
              onClick={() => onSelectStep(item.id)}
            >
              <span className={styles.stepHeading}>
                <span>{i + 1}</span>
                <strong>{formatChordSymbol(item.spec)}</strong>
              </span>
              <span className={styles.frets}>
                {item.frets ? formatFretTab(item.frets) : t('chords.noShape')}
              </span>
              {item.overlay && (
                <span className={styles.scaleName}>{resolveHarmonicCollection(item.overlay).displayTitle}</span>
              )}
            </button>
          </li>
        ))}
      </ol>
      <div className={styles.actions}>
        <Button size="sm" icon="add" onClick={onAddStep}>{t('chords.add')}</Button>
        <Button
          size="sm"
          variant="ghost"
          icon="arrow_back"
          title={t('chords.earlier')}
          aria-label={t('chords.earlier')}
          disabled={activeIndex <= 0}
          onClick={() => onMoveStep(-1)}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="arrow_forward"
          title={t('chords.later')}
          aria-label={t('chords.later')}
          disabled={activeIndex >= sequence.chords.length - 1}
          onClick={() => onMoveStep(1)}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="remove"
          title={t('chords.remove')}
          aria-label={t('chords.remove')}
          disabled={sequence.chords.length <= 1}
          onClick={onRemoveStep}
        />
      </div>
    </section>
  );
}
