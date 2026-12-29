import { useRef, useState, type ReactNode } from 'react';
import type { StudyTempoRamp } from '../../domain/studyTypes';
import { rampBpmAt, rampSteps, withRampStart } from '../../domain/studyTempoRamp';
import { useI18n } from '../../i18n/useI18n';
import { commitNumericDraft } from '../builder/numericDraftUtils';
import { Switch } from '../ui/Primitives';
import styles from './StudyRampControls.module.css';

interface Props {
  bpm: number;
  ramp?: StudyTempoRamp;
  onChange: (ramp?: StudyTempoRamp) => void;
  playing?: boolean;
  completed?: number;
  secondsToTarget?: number;
  onSeek?: (step: number) => void;
  extraControls?: ReactNode;
  trailingActions?: ReactNode;
}

function RampField({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return <label>
    {label}
    <input type="number" inputMode="numeric" value={draft ?? value} min={min} max={max}
      onChange={e => {
        setDraft(e.currentTarget.value);
        if (e.currentTarget.validity.valid && Number.isInteger(e.currentTarget.valueAsNumber)) onChange(e.currentTarget.valueAsNumber);
      }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={e => {
        const next = commitNumericDraft(e.currentTarget.value, value, min, max);
        setDraft(undefined);
        if (next !== value) onChange(next);
      }} />
  </label>;
}

function RampSteps({ ramp, bpm, onSeek, playing }: Required<Pick<Props, 'ramp' | 'bpm'>> & Pick<Props, 'onSeek' | 'playing'>) {
  const { t } = useI18n();
  const last = rampSteps(ramp);
  const position = Math.ceil((bpm - ramp.startBpm) / ramp.stepBpm);
  const height = (tempo: number) => 90 - 80 * (tempo - ramp.startBpm) / (ramp.targetBpm - ramp.startBpm);
  const path = Array.from({ length: last }, (_, i) =>
    'H' + (100 * (i + 1) / last) + 'V' + height(rampBpmAt(ramp, i + 1))).join('');
  return <div className={styles.stair}>
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d={'M0 90' + path + 'V100H0Z'} fill="currentColor" opacity=".09" />
      <path d={'M0 90' + path} fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke"/>
    </svg>
    <span aria-hidden="true" style={{ left: 100 * position / last + '%', top: height(bpm) + '%' }} />
    {onSeek && !playing && <input type="range" aria-label={t('ramp.startStep')} min={0} max={last} value={position}
      aria-valuetext={bpm + ' BPM'} onChange={e => onSeek(e.currentTarget.valueAsNumber)} />}
  </div>;
}

export function StudyRampControls({
  bpm,
  ramp,
  onChange,
  onSeek,
  playing = false,
  completed = 0,
  secondsToTarget,
  extraControls,
  trailingActions,
}: Props) {
  const { t } = useI18n();
  const previous = useRef<StudyTempoRamp | undefined>(undefined);
  const title = t('ramp.tempo');
  const toggle = (enabled: boolean) => {
    if (!enabled) {
      previous.current = ramp;
      onChange(undefined);
    } else {
      onChange(previous.current ?? withRampStart({
        startBpm: bpm, targetBpm: Math.min(400, Math.max(120, bpm + 30)), stepBpm: 5, every: 4, unit: 'bars',
      }, bpm));
    }
  };
  const time = Math.round(secondsToTarget ?? 0);
  const reached = ramp && bpm >= ramp.targetBpm;
  const bars = t(ramp?.every === 1 ? 'ramp.bar' : 'ramp.bars');
  const loops = t(ramp?.every === 1 ? 'ramp.loop' : 'ramp.loops');
  const statusText = ramp && onSeek ? (
    reached ? t('ramp.targetReached', { value: bpm + ' BPM' })
      : playing ? t('ramp.nowProgress', { value: bpm + ' BPM', current: completed + 1, total: ramp.every, noun: ramp.unit === 'bars' ? bars : loops })
      : secondsToTarget === undefined ? t('ramp.needsLoop')
      : t('ramp.timeToTarget', { time: Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0') })
  ) : undefined;
  const hasHeaderExtras = Boolean(extraControls || trailingActions);
  const rampFields = ramp && (
    <fieldset aria-label={title} className={styles.fields} disabled={playing}>
      <RampField label={t('common.start') + ' (BPM)'} min={20} max={399} value={ramp.startBpm}
        onChange={n => onChange(withRampStart(ramp, n))} />
      <RampField label={t('ramp.increase') + ' (BPM)'} min={1} max={380} value={ramp.stepBpm}
        onChange={stepBpm => onChange({ ...ramp, stepBpm })} />
      <div className={styles.period}>
        <RampField label={t('ramp.every')} min={1} max={32} value={ramp.every}
          onChange={every => onChange({ ...ramp, every })} />
        <select aria-label={t('ramp.unit')} value={ramp.unit}
          onChange={e => onChange({ ...ramp, unit: e.target.value === 'bars' ? 'bars' : 'loops' })}>
          <option value="bars">{bars}</option>
          <option value="loops">{loops}</option>
        </select>
      </div>
      <RampField label={t('common.target') + ' (BPM)'} min={ramp.startBpm + 1} max={400} value={ramp.targetBpm}
        onChange={targetBpm => onChange({ ...ramp, targetBpm })} />
    </fieldset>
  );
  return <div className={styles.panel}>
    {hasHeaderExtras ? (
      <>
        <div className={styles.row}>
          <div className={styles.toggleGroup}>
            <Switch checked={!!ramp} disabled={playing} onChange={toggle} ariaLabel={title} offLabel={title} onLabel={title} />
            {extraControls}
          </div>
          {trailingActions}
        </div>
        {rampFields && <div className={styles.stackedFields}>{rampFields}</div>}
      </>
    ) : (
      <div className={ramp ? styles.controlsRow : styles.row}>
        <div className={styles.toggleSlot}>
          <Switch checked={!!ramp} disabled={playing} onChange={toggle} ariaLabel={title} offLabel={title} onLabel={title} />
        </div>
        {rampFields}
      </div>
    )}
    {ramp && <>
      <RampSteps ramp={ramp} bpm={bpm} onSeek={onSeek} playing={playing} />
      {onSeek && (statusText || !reached) && <div className={styles.footer}>
        {!reached && <span>{bpm} BPM</span>}
        {statusText && <span role="status" className={`${styles.status} mono-tabular`}>{statusText}</span>}
        {!reached && <span>{t('common.next')} · {Math.min(ramp.targetBpm, bpm + ramp.stepBpm)} BPM</span>}
      </div>}
    </>}
  </div>;
}
