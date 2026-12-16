import { useState } from 'react';
import type { ChordSequence } from '../../domain/chordSequence';
import { newChordId } from '../../domain/chordSequenceDraft';
import { transposeSequence } from '../../domain/chordTranspose';
import { DEFAULT_VARIATION_CYCLES, variationAt, type VariationPlan } from '../../domain/studyVariations';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button } from '../ui/Primitives';
import styles from './Study.module.css';

interface Settings {
  cycles?: number;
  disabled?: boolean;
  onChange: (cycles?: number) => void;
}

export function VariationSettings({ cycles, disabled, onChange }: Settings) {
  const { t } = useI18n();
  const [text, setText] = useState<string>();
  return <>
    <label><input type="checkbox" checked={!!cycles} disabled={disabled}
      onChange={event => onChange(event.target.checked ? DEFAULT_VARIATION_CYCLES : undefined)} />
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

export function VariationControls({ editing, plan, iteration, row, offset, command, ...settings }: Controls) {
  const { t } = useI18n();
  const { saveChordSequence } = usePractice();
  const [saved, setSaved] = useState<{ sequence: ChordSequence; offset: number }>();
  const label = (index: number) => index ? t('study.variation', { n: index }) : t('tabs.original');
  const next = plan && variationAt(plan, iteration + 1);
  const current = plan?.rows[row];
  const holding = plan?.changes.at(-1)?.hold;
  const isSaved = saved?.sequence === current && saved?.offset === offset;
  const save = () => {
    if (!current) return;
    const sequence = transposeSequence(current, offset, 'shape', 24);
    if (!sequence) return;
    saveChordSequence({ ...sequence, id: newChordId(), name: (sequence.name.trim() || t('chords.untitled')) + ' · ' + label(row) });
    setSaved({ sequence: current, offset });
  };
  return <div className={styles.row}>
    {!editing && <VariationSettings {...settings} />}
    {settings.cycles && !plan && <span className={styles.note} role="status">{t('study.noVariation')}</span>}
    {plan && settings.disabled && <>
      <strong>{label(row)}{next !== undefined && next !== row && ' → ' + label(next)}</strong>
      <Button size="sm" aria-pressed={holding} variant={holding ? 'primary' : 'secondary'}
        onClick={() => command('hold')}>{t('study.holdVariation')}</Button>
      <Button size="sm" title={t('study.nextVariation')} onClick={() => command('next')}>{t('common.next')}</Button>
      <Button size="sm" icon="save" onClick={save} disabled={!row || isSaved}>
        {isSaved ? t('common.saved') : t('study.saveVariation')}
      </Button>
    </>}
  </div>;
}
