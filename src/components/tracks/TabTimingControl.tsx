import { useId, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import {
  findPlayedBar, pinMatches, setBarStart, type PlayedBar, type TabTimingPin,
} from '../../tracks/tabTimeline';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './SyncedTabPreview.module.css';

interface Props {
  bars: readonly PlayedBar[];
  pins: readonly TabTimingPin[];
  offset: number;
  duration: number;
  getCurrentTime: () => number;
  pause: () => void;
  onSave: (pins: readonly TabTimingPin[], settingStart: boolean) => void;
}

export function TabTimingControl({ bars, pins, offset, duration, getCurrentTime, pause, onSave }: Props) {
  const { t } = useI18n();
  const id = useId();
  const [choice, setChoice] = useState<{ index: number; time: string } | null>(null);
  const stale = pins.some(pin => !pinMatches(pin, bars, duration));
  const time = Number(choice?.time);
  const next = choice?.time && time < duration ? setBarStart(pins, bars, choice.index, time) : null;
  const close = () => setChoice(null);
  const save = (result: readonly TabTimingPin[], settingStart = false) => {
    onSave(result, settingStart);
    close();
  };
  const open = () => {
    const now = getCurrentTime();
    pause();
    setChoice({ index: Math.max(0, findPlayedBar(bars, now + offset)), time: now.toFixed(3) });
  };
  const label = (bar: Pick<PlayedBar, 'barNumber' | 'pass'>, showPass: boolean) => {
    const name = t('callResp.barLabel', { n: bar.barNumber });
    return showPass ? name + ' · ' + t('timeline.passBadge', { pass: bar.pass }) : name;
  };

  return (
    <>
      <Button size="sm" variant="secondary" icon={stale ? 'warning' : 'timer'}
        onClick={open} disabled={!bars.length || duration <= 0} aria-haspopup="dialog">
        {t('transcription.anchors')}{pins.length > 0 && ' (' + pins.length + ')'}
      </Button>
      {choice && (
        <ModalDialog open title={t('transcription.anchors')} onClose={close}>
          <div className={styles.timingEditor}>
            <div className={styles.timingInputs}>
              <label htmlFor={id}>
                {t('syncedTab.writtenBar')}
                <select id={id} value={choice.index}
                  onChange={e => setChoice({ ...choice, index: Number(e.target.value) })}>
                  {bars.map((bar, i) => (
                    <option key={i} value={i}>{label(bar, bar.passes > 1)}</option>
                  ))}
                </select>
              </label>
              <label htmlFor={id + '-time'}>
                {t('transcription.start')}
                <input id={id + '-time'} type="number" min="0" step="0.001" max={duration}
                  value={choice.time} onChange={e => setChoice({ ...choice, time: e.target.value })} />
              </label>
            </div>
            <div role="status" className={styles.timingStatus}>
              {!next ? t('syncedTab.pinOrder') : stale ? t('syncedTab.pinStale') :
                t('syncedTab.pinHelp', { time: formatTrackTime(time, { showMilliseconds: true }) })}
            </div>
            <Button variant="primary" icon="timer" disabled={!next}
              onClick={() => next && save(next, true)}>{t('transcription.pin')}</Button>
            {pins.map(pin => {
              const name = label(pin, (bars[pin.occurrence]?.passes ?? 1) > 1 || pin.pass > 1);
              return (
                <div className={styles.timingRow} key={pin.occurrence}>
                  <span>{name}{!pinMatches(pin, bars, duration) && ' · ' + t('syncedTab.pinStale')}</span>
                  <span className="mono-tabular">{formatTrackTime(pin.time, { showMilliseconds: true })}</span>
                  <Button icon="delete" size="sm" variant="ghost"
                    aria-label={t('tabStrip.removeNamed', { name })}
                    onClick={() => save(pins.filter(p => p !== pin))} />
                </div>
              );
            })}
            {pins.length > 0 && (
              <Button variant="secondary" icon="restart_alt" onClick={() => save([])}>
                {t('syncedTab.resetTiming')}
              </Button>
            )}
          </div>
        </ModalDialog>
      )}
    </>
  );
}
