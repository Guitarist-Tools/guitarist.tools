import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PedalboardConfig } from '../../domain/pedalboard';
import { classifyMonitorLatency, MONITOR_TRIM_MAX_DB, MONITOR_TRIM_MIN_DB } from '../../audio/liveMonitorMath';
import {
  LIVE_BUFFER_OPTIONS,
  NativeLiveRig,
  peakToMeter,
  type NativeLiveRigSnapshot,
} from '../../audio/nativeLiveRig';
import { isTauriRuntime, listNativeAudioDevices, loadNativeAudioPrefs } from '../../audio/nativeRhythmBridge';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import styles from './LiveInputPanel.module.css';

const LATENCY_NOTE = {
  tight: 'tight',
  playable: 'playable',
  noticeable: 'noticeable lag. Try a smaller buffer',
} as const;

function describeStatus(snap: NativeLiveRigSnapshot): string {
  if (snap.status === 'connecting') return 'Opening your audio interface…';
  if (snap.status === 'error') return snap.error ?? 'Could not start the live rig.';
  if (snap.status === 'idle' || !snap.rig) return 'Off. Turn on to play through this rig on your audio interface.';
  const { rig } = snap;
  const parts = [
    rig.inputDevice === rig.outputDevice ? rig.inputDevice : `${rig.inputDevice} → ${rig.outputDevice}`,
    `${(rig.sampleRate / 1000).toFixed(1)} kHz`,
    rig.bufferFrames === snap.bufferFrames
      ? `${rig.bufferFrames} samples`
      : `${rig.bufferFrames} samples (the interface doesn't support ${snap.bufferFrames})`,
    `~${rig.latencyMs.toFixed(1)} ms (${LATENCY_NOTE[classifyMonitorLatency(rig.latencyMs)]})`,
  ];
  if (rig.modelSampleRate) parts.push(`amp resampled to ${(rig.modelSampleRate / 1000).toFixed(0)} kHz`);
  return parts.join(' · ');
}

function describeNotes(snap: NativeLiveRigSnapshot): string | null {
  if (snap.status !== 'live') return null;
  const notes: string[] = [];
  if (snap.loadError) notes.push(snap.loadError);
  const unsupported = snap.rig?.unsupportedPedals ?? [];
  if (unsupported.length > 0) notes.push(`Not available live yet, so bypassed: ${unsupported.join(', ')}.`);
  if (snap.rig && snap.rig.underruns > 0) {
    notes.push(`${snap.rig.underruns} dropout${snap.rig.underruns === 1 ? '' : 's'}. If you hear clicks, try a larger buffer.`);
  }
  return notes.length > 0 ? notes.join(' ') : null;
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
  if (!isTauriRuntime()) {
    return (
      <Card>
        <p className={styles.status}>Play Live, which runs your guitar through this rig, is available in the desktop app.</p>
      </Card>
    );
  }
  return <NativeLiveInputPanel board={board} />;
}

function NativeLiveInputPanel({ board }: { board: PedalboardConfig }) {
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
  const notes = describeNotes(snap);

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
            Play Live
          </Button>
          <label className={styles.field}>
            <span>Input</span>
            <select value={snap.inputChannel} onChange={(e) => rig.setInputChannel(Number(e.target.value))}>
              {Array.from({ length: channelCount }, (_, i) => (
                <option key={i} value={i}>
                  Ch {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Buffer</span>
            <select
              value={snap.bufferFrames}
              disabled={snap.status === 'connecting'}
              onChange={(e) => void rig.setBufferFrames(Number(e.target.value))}
            >
              {LIVE_BUFFER_OPTIONS.map((frames) => (
                <option key={frames} value={frames}>
                  {frames} ({((frames / sampleRate) * 1000).toFixed(1)} ms)
                </option>
              ))}
            </select>
          </label>
          <div className={styles.meter} aria-hidden="true">
            <div
              className={`${styles.meterFill} ${clipping ? styles.meterClip : ''}`}
              style={{ transform: `scaleX(${meter})` }}
            />
          </div>
          <label className={styles.trim}>
            <span>Trim</span>
            <input
              type="range"
              min={MONITOR_TRIM_MIN_DB}
              max={MONITOR_TRIM_MAX_DB}
              step={0.5}
              value={snap.trimDb}
              onChange={(e) => rig.setTrimDb(Number(e.target.value))}
            />
            <span className={styles.trimValue}>
              {snap.trimDb > 0 ? '+' : ''}
              {snap.trimDb.toFixed(1)} dB
            </span>
          </label>
        </div>
        <p className={`${styles.status} ${snap.status === 'error' ? styles.statusError : ''}`} aria-live="polite">
          {describeStatus(snap)}
          {notes && <span className={styles.note}> {notes}</span>}
        </p>
      </div>

      <ModalDialog
        open={snap.awaitingHeadphones}
        title="Wearing headphones?"
        onClose={() => {
          if (rig.getSnapshot().awaitingHeadphones) void rig.stop();
        }}
        footer={
          <>
            <Button variant="primary" onClick={() => rig.confirmHeadphones()}>
              I'm on headphones
            </Button>
            <Button variant="secondary" autoFocus onClick={() => void rig.stop()}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.status}>
          The input is <strong>{snap.rig?.inputDevice ?? 'a microphone'}</strong>, not an audio interface. Playing it
          through speakers can cause loud feedback, so use headphones.
        </p>
      </ModalDialog>
    </Card>
  );
}
