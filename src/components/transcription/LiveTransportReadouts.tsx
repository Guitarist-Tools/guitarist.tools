import { lazy, memo, useEffect, useRef, useSyncExternalStore } from 'react';
import { scoreCursor, type Passage } from '../../domain/transcription';
import type { TranscriptionPositionListener } from '../../tracks/transcriptionAudio';
import { CompactTab } from '../studies/CompactTab';
import { Button } from '../ui/Primitives';
import { time } from './locationsModel';
import styles from './Transcription.module.css';

const Notation = lazy(() => import('./Notation').then(m => ({ default: m.Notation })));

export const PlaybackClock = memo(function PlaybackClock({
  position,
  duration,
  getPosition,
  subscribePosition,
}: {
  position: number;
  duration: number;
  getPosition: () => number;
  subscribePosition: (listener: TranscriptionPositionListener) => () => void;
}) {
  const currentRef = useRef<HTMLTimeElement | null>(null);

  useEffect(() => {
    const sync = (pos: number) => {
      if (currentRef.current) currentRef.current.textContent = time(pos);
    };
    sync(getPosition());
    return subscribePosition(sync);
  }, [getPosition, subscribePosition]);

  return (
    <span className={styles.clock}>
      <time ref={currentRef}>{time(position)}</time> <span>/ {time(duration)}</span>
    </span>
  );
});

export const AddPassageButton = memo(function AddPassageButton({
  duration,
  position,
  getPosition,
  subscribePosition,
  label,
  onAdd,
}: {
  duration: number;
  position: number;
  getPosition: () => number;
  subscribePosition: (listener: TranscriptionPositionListener) => () => void;
  label: string;
  onAdd: (pos: number) => void;
}) {
  const canAdd = useSyncExternalStore(
    subscribePosition,
    () => duration - getPosition() >= 0.25,
    () => duration - position >= 0.25,
  );
  return (
    <Button icon="add" size="sm" disabled={!canAdd} onClick={() => onAdd(getPosition())}>
      {label}
    </Button>
  );
});

export const LiveTranscriptionScore = memo(function LiveTranscriptionScore({
  view,
  tab,
  times,
  position,
  getPosition,
  subscribePosition,
  playing,
  jump,
  notationLabel,
}: {
  view: 'tab' | 'notation';
  tab: Passage['tab'];
  times: number[];
  position: number;
  getPosition: () => number;
  subscribePosition: (listener: TranscriptionPositionListener) => () => void;
  playing: boolean;
  jump: (bar: number, step?: number) => void;
  notationLabel: string;
}) {
  const cursorKey = useSyncExternalStore(
    subscribePosition,
    () => {
      const c = scoreCursor(tab, times, getPosition());
      return `${c.bar}:${c.step}`;
    },
    () => {
      const c = scoreCursor(tab, times, position);
      return `${c.bar}:${c.step}`;
    },
  );
  const sep = cursorKey.indexOf(':');
  const bar = Number(cursorKey.slice(0, sep));
  const step = Number(cursorKey.slice(sep + 1));

  if (view === 'tab') {
    return <CompactTab tab={tab} bar={bar} step={step} isPlaying={playing} onSelect={jump} />;
  }
  return <Notation tab={tab} barIndex={bar} step={step} onSeek={jump} label={notationLabel} />;
});

export const PinAnchorButton = memo(function PinAnchorButton({
  min,
  max,
  position,
  getPosition,
  subscribePosition,
  label,
  onPin,
}: {
  min: number;
  max: number;
  position: number;
  getPosition: () => number;
  subscribePosition: (listener: TranscriptionPositionListener) => () => void;
  label: string;
  onPin: (seconds: number) => void;
}) {
  const canPin = useSyncExternalStore(
    subscribePosition,
    () => {
      const pos = getPosition();
      return pos > min && pos < max;
    },
    () => position > min && position < max,
  );
  return (
    <Button
      size="sm"
      icon="bookmark_add"
      disabled={!canPin}
      onClick={() => {
        const pos = getPosition();
        if (pos > min && pos < max) onPin(pos);
      }}
    >
      {label}
    </Button>
  );
});
