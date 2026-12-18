import { useState } from 'react';
import { FIXED_BEAT_UNITS, type FixedMetronome } from '../../domain/trackStudioPrefs';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { parseBeatTime } from '../../tracks/beatGridEdits';
import { Button } from '../ui/Primitives';
import styles from './SmartMetronomeBar.module.css';

const stamp = (time: number) => formatTrackTime(time, { showMilliseconds: true });

interface Props {
  fixed: FixedMetronome;
  suggestion: Pick<FixedMetronome, 'bpm' | 'firstDownbeat'> | null;
  duration: number;
  getCurrentTime: () => number;
  onChange: (next: FixedMetronome) => void;
}

export function FixedMetronomeControls({ fixed, suggestion, duration, getCurrentTime, onChange }: Props) {
  const { t } = useI18n();
  const [tempo, setTempo] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const bpm = tempo == null ? fixed.bpm : Number(tempo.replace(',', '.'));
  const validBpm = Number.isFinite(bpm) && bpm >= 30 && bpm <= 300;
  const downbeat = time == null ? fixed.firstDownbeat : parseBeatTime(time.replace(',', '.'));
  const lastMs = Math.ceil(duration * 1000) - 1;
  const validTime = downbeat != null && Math.round(downbeat * 1000) <= lastMs;

  function setDownbeat(seconds: number) {
    const firstDownbeat = Math.max(0, Math.min(lastMs, Math.round(seconds * 1000))) / 1000;
    setTime(null);
    if (firstDownbeat !== fixed.firstDownbeat) onChange({ ...fixed, firstDownbeat });
  }

  function nudge(earlier: boolean) {
    const label = t(earlier ? 'songs.downbeatEarlier' : 'songs.downbeatLater');
    return (
      <Button size="sm" aria-label={label} title={label}
        disabled={earlier ? fixed.firstDownbeat === 0 : Math.round(fixed.firstDownbeat * 1000) >= lastMs}
        onClick={() => setDownbeat(fixed.firstDownbeat + (earlier ? -0.01 : 0.01))}>
        {earlier ? '−10' : '+10'} ms
      </Button>
    );
  }

  const matches = suggestion && fixed.bpm === suggestion.bpm && fixed.firstDownbeat === suggestion.firstDownbeat;
  return (
    <div className={styles.fixedControls}>
      <label className={styles.controlField} title={t('songs.fixedTempoHint')}>
        <span className={styles.fieldLabel}>BPM</span>
        <input className={styles.tempo} aria-label={t('tabStrip.tempoBpmAria')} inputMode="decimal"
          aria-description={t('songs.fixedTempoHint')} value={tempo ?? String(fixed.bpm)} aria-invalid={!validBpm}
          onFocus={e => e.target.select()} onChange={e => setTempo(e.target.value)}
          onBlur={() => {
            setTempo(null);
            if (validBpm && bpm !== fixed.bpm) onChange({ ...fixed, bpm });
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') { e.preventDefault(); setTempo(null); }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              setTempo(null);
              const step = e.shiftKey ? 0.1 : 1;
              const next = (validBpm ? bpm : fixed.bpm) + (e.key === 'ArrowUp' ? step : -step);
              onChange({ ...fixed, bpm: Math.min(300, Math.max(30, next)) });
            }
          }} />
      </label>
      <div className={styles.controlField}>
        <select className={styles.compactSelect} aria-label={t('metronome.meter')} value={fixed.beatsPerBar}
          onChange={e => onChange({ ...fixed, beatsPerBar: Number(e.target.value) })}>
          {Array.from({ length: 32 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
        </select>
        /
        <select className={styles.compactSelect} aria-label={t('metronome.noteValue')} value={fixed.beatUnit}
          onChange={e => onChange({ ...fixed, beatUnit: Number(e.target.value) })}>
          {FIXED_BEAT_UNITS.map(unit => <option key={unit}>{unit}</option>)}
        </select>
      </div>
      <div className={styles.downbeatControls}>
        <label className={styles.controlField} title={t('songs.downbeatHint')}>
          <span className={styles.fieldLabel}>{t('songs.firstDownbeat')}</span>
          <input className={styles.firstDownbeat} value={time ?? stamp(fixed.firstDownbeat)} inputMode="decimal"
            aria-invalid={!validTime} aria-description={t('songs.downbeatHint')}
            onFocus={e => e.target.select()} onChange={e => setTime(e.target.value)}
            onBlur={() => validTime ? setDownbeat(downbeat) : setTime(null)}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') { e.preventDefault(); setTime(null); }
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                setDownbeat((validTime ? downbeat : fixed.firstDownbeat) + (e.key === 'ArrowUp' ? 0.001 : -0.001));
              }
            }} />
        </label>
        <div className={styles.controlField}>{nudge(true)}{nudge(false)}</div>
        <Button size="sm" onClick={() => setDownbeat(getCurrentTime())}>
          {t('songs.usePlayhead')}
        </Button>
      </div>
      {suggestion && (
        <Button size="sm" variant="ghost" className={styles.suggestion}
          icon={matches ? 'check' : 'refresh'} disabled={!!matches}
          title={t('tabs.useSuggestion')} onClick={() => onChange({ ...fixed, ...suggestion })}>
          {t('songs.tempoSuggestion', { bpm: suggestion.bpm, time: stamp(suggestion.firstDownbeat) })}
        </Button>
      )}
    </div>
  );
}
