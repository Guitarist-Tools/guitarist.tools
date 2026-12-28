import { useId, useState } from 'react';
import { parseBeatGroups } from '../../domain/beatGroups';
import { parseGroupEntry, type GroupEntry } from '../../domain/metronomeGroups';
import type { Meter } from '../../domain/studyTypes';
import { useI18n } from '../../i18n/useI18n';
import { SettingHelp } from '../ui/SettingHelp';
import styles from './StudioPulseEditor.module.css';

type Props = {
  beats: number;
  groups: readonly number[];
  disabled?: boolean;
  className?: string;
} & (
  | { unit: number; onApply: (entry: GroupEntry, meter: Meter) => void }
  | { unit?: undefined; onChange: (groups: number[]) => void }
);

/** Beat-grid edits preview live. Metronome commands replace dots only on Enter or blur. */
export function AccentGroups(props: Props) {
  const { disabled, className } = props;
  // Playback can cross a barline while the player is still typing.
  const [target, setTarget] = useState<Meter>();
  const { beats, groups, unit } = target ?? props;
  const { t } = useI18n();
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string>();
  const display = groups.join('+');
  const parse = unit === undefined ? parseBeatGroups : parseGroupEntry;
  const entry = parse(draft ?? display, beats);
  const label = t('study.group');
  const input = (
    <input id={unit !== undefined ? inputId : undefined} className={className} value={draft ?? display} aria-label={label} disabled={disabled}
      aria-invalid={!entry} aria-describedby={!entry ? errorId : unit !== undefined ? helpId : undefined}
      onFocus={() => {
        if (unit !== undefined) setTarget({ beats, unit, groups: [...groups] });
      }}
      onChange={e => {
        const raw = e.target.value;
        setDraft(raw);
        if (props.unit === undefined) {
          const next = parseBeatGroups(raw, beats);
          if (next && next.join('+') !== display) props.onChange(next);
        }
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.key === 'Enter') {
          // Reapply the displayed groups after a fill, mute or manual dot edit.
          if (props.unit !== undefined && target && draft === undefined && entry) props.onApply(entry, target);
          e.currentTarget.blur();
        } else setDraft(undefined);
      }}
      onBlur={() => {
        if (props.unit !== undefined && target && !disabled && draft !== undefined && entry) props.onApply(entry, target);
        setDraft(undefined);
        setTarget(undefined);
      }}
    />
  );
  if (unit === undefined) {
    return (
      <label>
        {label}
        {input}
        {!entry && <small id={errorId} role="alert">{t('study.groupError', { beats })}</small>}
      </label>
    );
  }
  return (
    <div className={styles.grouping}>
      <label htmlFor={inputId} className={styles.groupingLabel}>
        {label} · {beats}/{unit}
      </label>
      <div className={styles.groupingControl}>
        {input}
        <SettingHelp id={helpId} label={label} text={t('metronome.groupShortcuts')} />
      </div>
      {!entry && <small id={errorId} role="alert">{t('study.groupError', { beats })}</small>}
    </div>
  );
}
