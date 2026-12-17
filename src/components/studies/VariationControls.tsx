import { memo, useState } from 'react';
import type { ChordSequence } from '../../domain/chordSequence';
import { newChordId } from '../../domain/chordSequenceDraft';
import { transposeSequence } from '../../domain/chordTranspose';
import { DEFAULT_VARIATION_CYCLES, playableVariation, type VariationPlan } from '../../domain/studyVariations';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { Button } from '../ui/Primitives';
import styles from './Study.module.css';

interface Settings {
  cycles?: number;
  disabled?: boolean;
  onChange: (cycles?: number) => void;
}

/** Checkbox and cycle-count inputs for opting into automatic voicing rotation. */
export function VariationSettings({ cycles, disabled, onChange }: Settings) {
  const { t } = useI18n();
  const [text, setText] = useState<string>();
  return <>
    <label><input type="checkbox" checked={!!cycles} disabled={disabled}
      onChange={event => {
        setText(undefined);
        onChange(event.target.checked ? DEFAULT_VARIATION_CYCLES : undefined);
      }} />
      {t('study.varyVoicings')}</label>
    {!!cycles && <label>{t('study.variationCycles')}
      <input type="number" min={1} max={999} value={text ?? cycles} disabled={disabled} onChange={event => {
        setText(event.target.value);
        const n = event.target.valueAsNumber;
        if (Number.isInteger(n) && n >= 1 && n <= 999) onChange(n);
      }} onBlur={() => setText(undefined)} />
    </label>}
  </>;
}

interface Controls extends Settings {
  editing?: boolean;
  plan?: VariationPlan;
  iteration: number;
  row: number;
  offset: number;
  command: (action: 'hold' | 'next') => void;
}

/** Run-only variation toggle and live playback controls (Hold, Next, Save variation). */
export const VariationControls = memo(function VariationControls({ editing, plan, iteration, row, offset, command, ...settings }: Controls) {
  const { t } = useI18n();
  const { saveChordSequence } = usePractice();
  const [saved, setSaved] = useState<{ sequence: ChordSequence; offset: number }>();
  const showNoVariation = Boolean(settings.cycles && !plan);
  const showLiveControls = Boolean(plan && settings.disabled);
  if (editing && !showNoVariation && !showLiveControls) return null;

  const label = (index: number) => index ? t('study.variation', { n: index }) : t('tabs.original');
  const next = plan && playableVariation(plan, iteration + 1, offset);
  const current = plan?.rows[row];
  const holding = Boolean(plan?.changes.at(-1)?.hold);
  const isSaved = saved?.sequence === current && saved?.offset === offset;
  const save = () => {
    if (!current) return;
    const sequence = transposeSequence(current, offset, 'shape', 24);
    if (!sequence) return;
    const name = (sequence.name.trim() || t('chords.untitled')) + ' · ' + label(row);
    saveChordSequence({ ...sequence, id: newChordId(), name });
    showAppToast({ tone: 'success', message: t('tabs.saved', { name }) });
    setSaved({ sequence: current, offset });
  };
  return <div className={styles.row}>
    {!editing && <VariationSettings {...settings} />}
    {showNoVariation && <span className={styles.note} role="status">{t('study.noVariation')}</span>}
    {showLiveControls && <>
      <strong role="status" aria-live="polite" aria-atomic="true">
        {label(row)}{next !== undefined && next !== row && ' → ' + label(next)}
      </strong>
      <Button
        size="sm"
        className={styles.variationHold}
        icon={holding ? 'lock' : 'lock_open'}
        aria-pressed={holding}
        variant={holding ? 'primary' : 'secondary'}
        onClick={() => command('hold')}
      >
        {t('study.holdVariation')}
      </Button>
      <Button
        size="sm"
        aria-label={`${t('common.next')} · ${t('study.nextVariation')}`}
        title={t('study.nextVariation')}
        onClick={() => command('next')}
      >
        {t('common.next')}
      </Button>
      <Button size="sm" icon="save" onClick={save} disabled={!row || isSaved}>
        {isSaved ? t('common.saved') : t('study.saveVariation')}
      </Button>
    </>}
  </div>;
});
