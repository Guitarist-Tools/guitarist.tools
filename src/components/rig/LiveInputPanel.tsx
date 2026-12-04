import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PedalboardConfig } from '../../domain/pedalboard';
import {
  assessInputLevel,
  classifyMonitorLatency,
  EXPECTED_INPUT_METER_POS,
  EXPECTED_INPUT_PEAK_DBFS,
  MONITOR_TRIM_MAX_DB,
  MONITOR_TRIM_MIN_DB,
} from '../../audio/liveMonitorMath';
import {
  LIVE_BUFFER_OPTIONS,
  NativeLiveRig,
  peakToMeter,
  type NativeLiveRigSnapshot,
} from '../../audio/nativeLiveRig';
import { isTauriRuntime, listNativeAudioDevices, loadNativeAudioPrefs } from '../../audio/nativeRhythmBridge';
import { useI18n, type TranslateFn } from '../../i18n/useI18n';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import styles from './LiveInputPanel.module.css';

const LATENCY_KEY = {
  tight: 'rig.live.latencyTight',
  playable: 'rig.live.latencyPlayable',
  noticeable: 'rig.live.latencyNoticeable',
} as const;

function describeStatus(snap: NativeLiveRigSnapshot, t: TranslateFn): string {
  if (snap.status === 'connecting') return t('rig.live.connecting');
  if (snap.status === 'error') return snap.error ?? t('rig.live.startFailed');
  if (snap.status === 'idle' || !snap.rig) return t('rig.live.off');
  const { rig } = snap;
  const parts = [
    rig.inputDevice === rig.outputDevice ? rig.inputDevice : `${rig.inputDevice} → ${rig.outputDevice}`,
    t('rig.live.sampleRate', { rate: (rig.sampleRate / 1000).toFixed(1) }),
    rig.bufferFrames === snap.bufferFrames
      ? t('rig.live.samples', { frames: rig.bufferFrames })
      : t('rig.live.samplesUnsupported', { actual: rig.bufferFrames, requested: snap.bufferFrames }),
    t('rig.live.latency', {
      ms: rig.latencyMs.toFixed(1),
      quality: t(LATENCY_KEY[classifyMonitorLatency(rig.latencyMs)]),
    }),
  ];
  if (rig.modelSampleRate) parts.push(t('rig.live.resampled', { rate: (rig.modelSampleRate / 1000).toFixed(0) }));
  return parts.join(' · ');
}

function describeNotes(snap: NativeLiveRigSnapshot, t: TranslateFn): string | null {
  if (snap.status !== 'live') return null;
  const notes: string[] = [];
  if (snap.loadError) notes.push(snap.loadError);
  const unsupported = snap.rig?.unsupportedPedals ?? [];
  if (unsupported.length > 0) notes.push(t('rig.live.unsupportedPedals', { pedals: unsupported.join(', ') }));
  const dropouts = snap.rig?.underruns ?? 0;
  if (dropouts === 1) notes.push(t('rig.live.dropoutOne'));
  else if (dropouts > 1) notes.push(t('rig.live.dropoutMany', { count: dropouts }));
  return notes.length > 0 ? notes.join(' ') : null;
}

/** One line: what the interface is sending, what the rigs expect, and what to change. */
function describeLevel(snap: NativeLiveRigSnapshot, t: TranslateFn): { text: string; warn: boolean } | null {
  if (snap.status !== 'live') return null;
  const target = String(EXPECTED_INPUT_PEAK_DBFS);
  const level = assessInputLevel(snap.heldPeak, snap.trimDb);
  if (level.status === 'waiting' || level.peakDb === null || level.effectiveDb === null) {
    return { text: t('rig.live.levelWaiting', { target }), warn: false };
  }
  const peak = level.peakDb.toFixed(1);
  const reading =
    snap.trimDb === 0
      ? t('rig.live.levelPeak', { peak, target })
      : t('rig.live.levelPeakTrimmed', { peak, effective: level.effectiveDb.toFixed(1), target });
  const db = Math.abs(level.adjustDb);
  const hint =
    level.status === 'clipping'
      ? t('rig.live.levelClipping', { db })
      : level.status === 'hot'
        ? t('rig.live.levelHot', { db })
        : level.status === 'quiet'
          ? t('rig.live.levelQuiet', { db })
          : t('rig.live.levelOk');
  return { text: `${reading} ${hint}`, warn: level.status !== 'ok' };
}

function useInputChannelCount(rigChannels: number | undefined): number {
  const [count, setCount] = useState(2);
  useEffect(() => {
    let cancelled = false;
    void listNativeAudioDevices()
      .then((list) => {
        const name = loadNativeAudioPrefs().inputDevice ?? list.recommendedInput;
        const device = list.inputs.find((d) => d.name === name) ?? list.inputs[0];
        if (!cancelled && device) setCount(Math.max(1, device.channels));
      })
      .catch(() => {
        // Keep the default list; the live status corrects it once running.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return rigChannels ?? count;
}

/** Desktop live play-through: guitar → native NAM amp + cab → interface outputs. */
export function LiveInputPanel({ board }: { board: PedalboardConfig }) {
  const { t } = useI18n();
  if (!isTauriRuntime()) {
    return (
      <Card>
        <p className={styles.status}>{t('rig.live.desktopOnly')}</p>
      </Card>
    );
  }
  return <NativeLiveInputPanel board={board} />;
}

function NativeLiveInputPanel({ board }: { board: PedalboardConfig }) {
  const { t } = useI18n();
  const [rig] = useState(() => new NativeLiveRig());
  const snap = useSyncExternalStore(rig.subscribe, rig.getSnapshot);
  const channelCount = useInputChannelCount(snap.rig?.inputChannels);
  const sampleRate = snap.rig?.sampleRate ?? 48_000;

  useEffect(() => () => void rig.stop(), [rig]);
  useEffect(() => {
    void rig.syncBoard(board);
  }, [board, rig]);

  const isOn = snap.status === 'live' || snap.status === 'connecting';
  const toggle = () => void (isOn ? rig.stop() : rig.start(board));
  const meter = peakToMeter(snap.rig?.inputPeak ?? 0);
  const clipping = (snap.rig?.inputPeak ?? 0) >= 0.98;
  const notes = describeNotes(snap, t);
  const level = describeLevel(snap, t);

  return (
    <Card>
      <div className={styles.panel}>
        <div className={styles.row}>
          <Button
            variant={isOn ? 'primary' : 'secondary'}
            size="sm"
            icon={isOn ? 'graphic_eq' : 'cable'}
            role="switch"
            aria-checked={isOn}
            onClick={toggle}
          >
            {t('rig.live.toggle')}
          </Button>
          <label className={styles.field}>
            <span>{t('rig.live.input')}</span>
            <select value={snap.inputChannel} onChange={(e) => rig.setInputChannel(Number(e.target.value))}>
              {Array.from({ length: channelCount }, (_, i) => (
                <option key={i} value={i}>
                  {t('rig.live.channel', { n: i + 1 })}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>{t('rig.live.buffer')}</span>
            <select
              value={snap.bufferFrames}
              disabled={snap.status === 'connecting'}
              onChange={(e) => void rig.setBufferFrames(Number(e.target.value))}
            >
              {LIVE_BUFFER_OPTIONS.map((frames) => (
                <option key={frames} value={frames}>
                  {t('rig.live.bufferOption', { frames, ms: ((frames / sampleRate) * 1000).toFixed(1) })}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.meter} aria-hidden="true">
            <div
              className={`${styles.meterFill} ${clipping ? styles.meterClip : ''}`}
              style={{ transform: `scaleX(${meter})` }}
            />
            <div className={styles.meterTarget} style={{ insetInlineStart: `${EXPECTED_INPUT_METER_POS * 100}%` }} />
          </div>
          <label className={styles.trim}>
            <span>{t('rig.live.trim')}</span>
            <input
              type="range"
              min={MONITOR_TRIM_MIN_DB}
              max={MONITOR_TRIM_MAX_DB}
              step={0.5}
              value={snap.trimDb}
              onChange={(e) => rig.setTrimDb(Number(e.target.value))}
            />
            <span className={styles.trimValue}>
              {t('rig.live.dbValue', { value: `${snap.trimDb > 0 ? '+' : ''}${snap.trimDb.toFixed(1)}` })}
            </span>
          </label>
        </div>
        <p className={`${styles.status} ${snap.status === 'error' ? styles.statusError : ''}`} aria-live="polite">
          {describeStatus(snap, t)}
          {notes && <span className={styles.note}> {notes}</span>}
        </p>
        <p className={`${styles.level} ${level?.warn ? styles.note : ''}`} aria-live="polite">
          {level?.text}
        </p>
      </div>

      <ModalDialog
        open={snap.awaitingHeadphones}
        title={t('rig.live.headphonesTitle')}
        onClose={() => {
          if (rig.getSnapshot().awaitingHeadphones) void rig.stop();
        }}
        footer={
          <>
            <Button variant="primary" onClick={() => rig.confirmHeadphones()}>
              {t('rig.live.headphonesConfirm')}
            </Button>
            <Button variant="secondary" autoFocus onClick={() => void rig.stop()}>
              {t('common.cancel')}
            </Button>
          </>
        }
      >
        <p className={styles.status}>
          {t('rig.live.headphonesBody', { device: snap.rig?.inputDevice ?? t('rig.live.headphonesUnknownDevice') })}
        </p>
      </ModalDialog>
    </Card>
  );
}
