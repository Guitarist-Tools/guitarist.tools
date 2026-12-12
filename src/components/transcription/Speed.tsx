import { useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './Transcription.module.css';

const presets = [25, 33, 40, 50, 60, 70, 75, 80, 85, 90, 95, 100, 110, 125, 150, 200];

export function Speed({speed, change}: {speed:number; change:(speed:number) => void}) {
  const {t} = useI18n();
  const [draft, setDraft] = useState<string>();
  const dragging = useRef(false);
  const percent = Math.round(speed * 100);
  const commit = (value: string) => {
    setDraft(undefined);
    if (!value || !Number.isFinite(+value)) return;
    const next = Math.max(25,Math.min(200,Math.round(+value)));
    if (next !== percent) change(next/100);
  };

  return <div className={styles.speed}>
    <select aria-label={t('transcription.speedPresets')} value="" onChange={e => commit(e.currentTarget.value)}>
      <option value="" disabled>{t('common.speed')}</option>
      {presets.map(n => <option key={n} value={n}>{n}%</option>)}
    </select>
    <input type="range" min={25} max={200} step={1} aria-label={t('common.speed')}
      value={draft || percent} aria-valuetext={(draft || percent) + '%'}
      onPointerDown={e => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onChange={e => {
        // Rebuilding the pitch restorer on every pointer move interrupts playback.
        if (dragging.current) setDraft(e.currentTarget.value);
        else commit(e.currentTarget.value);
      }}
      onPointerUp={e => {dragging.current=false; commit(e.currentTarget.value);}}
      onPointerCancel={() => {dragging.current=false; setDraft(undefined);}}/>
    <input type="number" min={25} max={200} step={1} aria-label={t('transcription.speedPercent')}
      value={draft ?? percent} onChange={e => setDraft(e.currentTarget.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(undefined);
      }} onBlur={e => commit(e.currentTarget.value)}/>
    <span>%</span>
  </div>;
}
