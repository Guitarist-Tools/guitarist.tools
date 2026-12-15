import { useId, useState } from 'react';
import type { SectionMode } from '../../domain/tabMeter';
import { useI18n } from '../../i18n/useI18n';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './TabBuilder.module.css';

const PRESETS = [[4,4], [3,4], [2,4], [5,4], [6,4], [7,4], [6,8], [7,8], [9,8], [12,8]] as const;

export function TimeSignatureSelect({ value, title, onChange }: {
  value: string;
  title?: string;
  onChange: (beats: number, beatType: 4 | 8) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      aria-label={t('tabs.measureTimeSignature')}
      title={title}
      value={value}
      onChange={event => {
        const preset = PRESETS.find(([beats, unit]) => `${beats}/${unit}` === event.target.value);
        if (preset) onChange(preset[0], preset[1]);
      }}
    >
      {!PRESETS.some(([beats, unit]) => `${beats}/${unit}` === value) &&
        <option value={value} disabled={!value}>{value || t('tabs.mixed')}</option>}
      {PRESETS.map(([beats, unit]) => {
        const name = `${beats}/${unit}`;
        return <option key={name} value={name}>{name}</option>;
      })}
    </select>
  );
}

export function MeterSectionDialog({ meter, scope, onCancel, onApply }: {
  meter: { beats: number; beatType: number };
  scope: string;
  onCancel: () => void;
  onApply: (mode: SectionMode) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const formId = useId();
  const [mode, setMode] = useState<SectionMode>('preserve');
  const title = `${t('tabs.changeMeter', meter)} · ${scope}`;
  return (
    <ModalDialog
      open
      title={title}
      onClose={onCancel}
      footer={<>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button type="submit" form={formId} variant="primary">{t('tabs.applyMeter')}</Button>
      </>}
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          onApply(mode);
        }}
      >
        <div role="radiogroup" aria-label={title} className={styles.sectionChoiceGroup}>
          {(['preserve', 'continuous'] as const).map(option => (
            <label key={option} className={styles.sectionChoice}>
              <input
                type="radio" name={name} value={option} checked={mode === option}
                aria-labelledby={`${name}-${option}`}
                aria-describedby={`${name}-${option}-hint`}
                onChange={() => setMode(option)}
              />
              <span>
                <strong id={`${name}-${option}`}>{t(`tabs.meter.${option}`)}</strong>
                <span id={`${name}-${option}-hint`}>{t(`tabs.meter.${option}Hint`)}</span>
              </span>
            </label>
          ))}
        </div>
      </form>
    </ModalDialog>
  );
}
