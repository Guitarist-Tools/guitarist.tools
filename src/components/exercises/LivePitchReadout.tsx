import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LivePitchReadout } from '../../state/useLivePitch';

type SubscribeReadout = (listener: (readout: LivePitchReadout) => void) => () => void;
type GetReadout = () => LivePitchReadout;

/**
 * Imperative compositor-only `scaleX` input level meter leaf. Subscribes directly to
 * `useLivePitch` readout broadcasts when available so parent exercises run with zero
 * high-frequency React re-renders.
 */
export const LiveSignalMeter = memo(function LiveSignalMeter({
  subscribeReadout,
  getReadout,
  fallbackLevel = 0,
  wrapClassName,
  labelClassName,
  trackClassName,
  fillClassName,
  label,
}: {
  readonly subscribeReadout?: SubscribeReadout;
  readonly getReadout?: GetReadout;
  readonly fallbackLevel?: number;
  readonly wrapClassName?: string;
  readonly labelClassName?: string;
  readonly trackClassName?: string;
  readonly fillClassName?: string;
  readonly label: string;
}) {
  const fillRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const applyLevel = (level: number) => {
      if (!fillRef.current) return;
      const ratio = Math.min(1, Math.max(0, level));
      fillRef.current.style.transform = `scaleX(${ratio.toFixed(3)})`;
    };
    applyLevel(getReadout ? getReadout().inputLevel : fallbackLevel);
    if (!subscribeReadout) return;
    return subscribeReadout((next) => applyLevel(next.inputLevel));
  }, [fallbackLevel, getReadout, subscribeReadout]);

  const initialRatio = Math.min(1, Math.max(0, getReadout ? getReadout().inputLevel : fallbackLevel));
  return (
    <div className={wrapClassName} title={label}>
      <span className={labelClassName}>{label}</span>
      <div className={trackClassName} aria-hidden="true">
        <div
          ref={fillRef}
          className={fillClassName}
          style={{ transform: `scaleX(${initialRatio.toFixed(3)})` }}
        />
      </div>
    </div>
  );
});

/**
 * Isolates 20 Hz live pitch name/frequency updates into a single leaf component so
 * enclosing fretboards, SVG diagrams, and control rows remain render-free between hits.
 */
export const LivePitchReadoutLeaf = memo(function LivePitchReadoutLeaf({
  subscribeReadout,
  getReadout,
  fallbackNoteName,
  fallbackFrequency,
  fallbackMidiNote = null,
  render,
}: {
  readonly subscribeReadout?: SubscribeReadout;
  readonly getReadout?: GetReadout;
  readonly fallbackNoteName: string | null;
  readonly fallbackFrequency: number;
  readonly fallbackMidiNote?: number | null;
  readonly render: (readout: LivePitchReadout) => ReactNode;
}) {
  const [readout, setReadout] = useState<LivePitchReadout>(() =>
    getReadout
      ? getReadout()
      : {
          midiNote: fallbackMidiNote,
          noteName: fallbackNoteName,
          frequency: fallbackFrequency,
          cents: 0,
          inputLevel: 0,
        },
  );

  useEffect(() => {
    if (getReadout) {
      setReadout(getReadout());
    }
    if (!subscribeReadout) return;
    return subscribeReadout((next) => {
      setReadout((prev) =>
        prev.noteName === next.noteName &&
        prev.frequency === next.frequency &&
        prev.midiNote === next.midiNote &&
        Math.round(prev.cents ?? 0) === Math.round(next.cents ?? 0)
          ? prev
          : next,
      );
    });
  }, [getReadout, subscribeReadout]);

  const active = subscribeReadout
    ? readout
    : {
        midiNote: fallbackMidiNote,
        noteName: fallbackNoteName,
        frequency: fallbackFrequency,
        cents: 0,
        inputLevel: 0,
      };

  return <>{render(active)}</>;
});
