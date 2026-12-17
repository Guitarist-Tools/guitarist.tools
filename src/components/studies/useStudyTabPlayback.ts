import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isPosInLoopRange,
  resolvePlayStartPos,
  resolveSeekWithLoop,
  TabPlaybackEngine,
  type TabLoopRange,
  type TabMetronomeConfig,
  type TabPos,
} from '../../audio/guitarSynth';
import type { Study } from '../../domain/studies';
import type { StudyRange } from '../../domain/studyTimeline';
import type { TabBar } from '../../domain/tabModel';
import type { PedalboardConfig } from '../../domain/pedalboard';
import type { MetronomeSound } from '../../domain/types';
import { createDefaultTabLoopRange } from '../tabs/tabLoopKeyboard';

export interface DirectTabPlaybackCursor {
  readonly bar: number;
  readonly step: number;
  readonly beat: number;
  readonly pass: number;
  readonly count?: number;
}

/** Clamps a loop range against the current bar list so edits/switches never leave stale bounds. */
export function clampTabLoopRange(
  bars: readonly TabBar[],
  range: TabLoopRange | null,
): TabLoopRange | null {
  if (!range || bars.length === 0) return null;
  const minBarIdx = bars[0]!.index;
  const maxBarIdx = bars[bars.length - 1]!.index;
  const startBar = Math.max(minBarIdx, Math.min(maxBarIdx, range.startBar));
  const endBar = Math.max(startBar, Math.min(maxBarIdx, range.endBar));
  const startBarObj = bars.find((b) => b.index === startBar) ?? bars[0]!;
  const endBarObj = bars.find((b) => b.index === endBar) ?? bars[bars.length - 1]!;
  const startMinStep = startBarObj.columns[0]?.stepInBar ?? 0;
  const startMaxStep =
    startBarObj.columns.length > 0
      ? startBarObj.columns[startBarObj.columns.length - 1]!.stepInBar
      : Math.max(0, startBarObj.stepsPerBar - 1);
  const endMinStep = endBarObj.columns[0]?.stepInBar ?? 0;
  const endMaxStep =
    endBarObj.columns.length > 0
      ? endBarObj.columns[endBarObj.columns.length - 1]!.stepInBar
      : Math.max(0, endBarObj.stepsPerBar - 1);
  const startStep = Math.max(startMinStep, Math.min(startMaxStep, range.startStep));
  const endStep =
    startBar === endBar
      ? Math.max(startStep, Math.min(endMaxStep, range.endStep))
      : Math.max(endMinStep, Math.min(endMaxStep, range.endStep));
  return { startBar, startStep, endBar, endStep };
}

/** Converts a step-level tab loop range into a bar-level `StudyRange` for hybrid studies or excerpts. */
export function toStudyBarRange(
  bars: readonly TabBar[],
  loopRange: TabLoopRange | null,
): StudyRange | undefined {
  if (!loopRange || bars.length <= 1) return undefined;
  const from = Math.max(0, Math.min(bars.length - 1, loopRange.startBar));
  const to = Math.max(from, Math.min(bars.length - 1, loopRange.endBar));
  return { from, to };
}

/** Returns true when a study can run directly on `TabPlaybackEngine` for Tabs-UI playback parity. */
export function canUseDirectTabEngine(study: Study, hasCustomMetronome: boolean): boolean {
  return Boolean(
    study.tab &&
      study.tab.bars.length > 0 &&
      !hasCustomMetronome &&
      !study.scale &&
      !study.views.includes('fretboard') &&
      !study.harmony &&
      !study.rhythm &&
      !study.melody &&
      !study.echo &&
      !study.rotation &&
      !study.advancePosition &&
      !study.transpose,
  );
}

/** Formats a `TabLoopRange` as `bar.step – bar.step` using 1-based bar numbers. */
export function formatTabLoopSpan(
  bars: readonly TabBar[],
  range: TabLoopRange,
): { readonly from: string; readonly to: string } {
  const startNum = bars.find((b) => b.index === range.startBar)?.barNumber ?? range.startBar + 1;
  const endNum = bars.find((b) => b.index === range.endBar)?.barNumber ?? range.endBar + 1;
  return {
    from: `${startNum}.${range.startStep + 1}`,
    to: `${endNum}.${range.endStep + 1}`,
  };
}

function deriveBeatFromStep(barObj: TabBar | undefined, step: number): number {
  if (!barObj) return 0;
  const beats = Math.max(1, barObj.beats || 4);
  const steps = Math.max(1, barObj.stepsPerBar || 16);
  return Math.max(0, Math.min(beats - 1, Math.floor((step / steps) * beats)));
}

export interface UseStudyTabPlaybackOptions {
  readonly enabled: boolean;
  readonly bars: readonly TabBar[];
  readonly instrument: Study['instrument'];
  readonly capo: number;
  readonly baseBpm: number;
  readonly speedRatio: number;
  readonly clickEnabled: boolean;
  readonly countInBars: number;
  readonly loopEnabled: boolean;
  readonly loopRange: TabLoopRange | null;
  readonly pedalboard: PedalboardConfig;
  readonly metronomeSound: MetronomeSound;
  readonly onPassIncrement: (delta: number) => void;
  readonly onCursorUpdate: (cursor: DirectTabPlaybackCursor | null) => void;
  readonly onEnded: () => void;
  readonly onError: (message: string) => void;
  readonly onLoopStateSync: (nextEnabled: boolean, nextRange: TabLoopRange | null) => void;
}

export function useStudyTabPlayback({
  enabled,
  bars,
  instrument,
  capo,
  baseBpm,
  speedRatio,
  clickEnabled,
  countInBars,
  loopEnabled,
  loopRange,
  pedalboard,
  metronomeSound,
  onPassIncrement,
  onCursorUpdate,
  onEnded,
  onError,
  onLoopStateSync,
}: UseStudyTabPlaybackOptions) {
  const engineRef = useRef<TabPlaybackEngine | null>(null);
  const cursorPosRef = useRef<TabPos | null>(null);
  const cursorListenersRef = useRef(new Set<(pos: TabPos | null) => void>());
  const lastIterationRef = useRef(0);
  const countingInRef = useRef(false);
  const barsRef = useRef(bars);
  const callbacksRef = useRef({
    onPassIncrement,
    onCursorUpdate,
    onEnded,
    onError,
    onLoopStateSync,
  });

  useEffect(() => {
    barsRef.current = bars;
  }, [bars]);

  useEffect(() => {
    callbacksRef.current = {
      onPassIncrement,
      onCursorUpdate,
      onEnded,
      onError,
      onLoopStateSync,
    };
  }, [onCursorUpdate, onEnded, onError, onLoopStateSync, onPassIncrement]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasCursor, setHasCursor] = useState(false);

  const publishCursor = useCallback((pos: TabPos | null) => {
    cursorPosRef.current = pos;
    cursorListenersRef.current.forEach((fn) => fn(pos));
    const has = pos !== null;
    setHasCursor((prev) => (prev === has ? prev : has));
  }, []);

  const subscribeCursor = useCallback((listener: (pos: TabPos | null) => void) => {
    cursorListenersRef.current.add(listener);
    listener(cursorPosRef.current);
    return () => {
      cursorListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      engineRef.current?.dispose();
      engineRef.current = null;
      return;
    }
    const engine = new TabPlaybackEngine();
    engine.onCursor = (bar, step, _column, iteration) => {
      countingInRef.current = false;
      publishCursor({ bar, step });
      const pass = Math.max(0, iteration);
      if (pass > lastIterationRef.current) {
        callbacksRef.current.onPassIncrement(pass - lastIterationRef.current);
        lastIterationRef.current = pass;
      }
      const barObj = barsRef.current.find((b) => b.index === bar) ?? barsRef.current[bar];
      callbacksRef.current.onCursorUpdate({
        bar,
        step,
        beat: deriveBeatFromStep(barObj, step),
        pass,
      });
    };
    engine.onCountInBeat = (beat, total) => {
      if (beat === null) {
        countingInRef.current = false;
        return;
      }
      countingInRef.current = true;
      const curBar = cursorPosRef.current?.bar ?? 0;
      callbacksRef.current.onCursorUpdate({
        bar: curBar,
        step: -1,
        beat: Math.max(0, beat - 1),
        pass: lastIterationRef.current,
        count: Math.max(1, total - beat + 1),
      });
    };
    engine.onEnded = () => {
      countingInRef.current = false;
      callbacksRef.current.onPassIncrement(1);
      setIsPlaying(false);
      publishCursor(null);
      callbacksRef.current.onCursorUpdate(null);
      callbacksRef.current.onEnded();
    };
    engine.onError = (message) => {
      countingInRef.current = false;
      setIsPlaying(false);
      callbacksRef.current.onError(message);
    };
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [enabled, publishCursor]);

  const firstBeats = Math.max(1, bars[0]?.beats || 4);
  const metronomeConfig = useMemo<TabMetronomeConfig>(
    () => ({
      enabled: clickEnabled,
      beatsPerBar: firstBeats,
      countInBeats: countInBars > 0 ? countInBars * firstBeats : 0,
      countInWithoutClick: true,
      countInOnLoop: true,
    }),
    [clickEnabled, countInBars, firstBeats],
  );

  useEffect(() => {
    if (!enabled || !engineRef.current) return;
    engineRef.current.configure({
      bars: bars as TabBar[],
      activeTrackInstrument: instrument,
      capo,
      baseBpm,
      speedRatio,
      pedalboard,
      volume: 0.85,
      metronome: metronomeConfig,
      metronomeSound,
      loopEnabled,
      loopRange,
    });
  }, [
    bars,
    baseBpm,
    capo,
    enabled,
    instrument,
    loopEnabled,
    loopRange,
    metronomeConfig,
    metronomeSound,
    pedalboard,
    speedRatio,
  ]);

  const startOrResume = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || bars.length === 0) return false;
    lastIterationRef.current = 0;
    const startPos = resolvePlayStartPos(cursorPosRef.current, loopEnabled, loopRange);
    publishCursor(startPos);
    engine.setLoop(loopEnabled, loopRange);
    engine.start(startPos);
    setIsPlaying(true);
    return true;
  }, [bars.length, loopEnabled, loopRange, publishCursor]);

  const pause = useCallback(() => {
    const wasCountingIn = countingInRef.current;
    engineRef.current?.stop();
    setIsPlaying(false);
    if (!wasCountingIn) return;
    countingInRef.current = false;
    const curPos = cursorPosRef.current;
    if (!curPos) {
      callbacksRef.current.onCursorUpdate(null);
      return;
    }
    const barObj = barsRef.current.find((b) => b.index === curPos.bar) ?? barsRef.current[curPos.bar];
    callbacksRef.current.onCursorUpdate({
      bar: curPos.bar,
      step: curPos.step,
      beat: deriveBeatFromStep(barObj, curPos.step),
      pass: lastIterationRef.current,
    });
  }, []);

  const stop = useCallback(() => {
    engineRef.current?.stop();
    countingInRef.current = false;
    setIsPlaying(false);
    lastIterationRef.current = 0;
    publishCursor(null);
    callbacksRef.current.onCursorUpdate(null);
  }, [publishCursor]);

  const applyLoopChange = useCallback(
    (nextEnabled: boolean, nextRange: TabLoopRange | null) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.setLoop(nextEnabled, nextRange);
      if (nextEnabled && nextRange) {
        const loopStart: TabPos = { bar: nextRange.startBar, step: nextRange.startStep };
        const curPos = cursorPosRef.current;
        if (isPlaying && (!curPos || !isPosInLoopRange(curPos, nextRange))) {
          lastIterationRef.current = 0;
          publishCursor(loopStart);
          engine.start(loopStart);
        } else if (!isPlaying) {
          publishCursor(loopStart);
        }
      }
    },
    [isPlaying, publishCursor],
  );

  const jumpToPos = useCallback(
    (pos: TabPos) => {
      const engine = engineRef.current;
      if (!engine) return;
      const { startPos, nextLoopEnabled, nextLoopRange } = resolveSeekWithLoop(
        pos,
        loopEnabled,
        loopRange,
      );
      if (nextLoopEnabled !== loopEnabled || nextLoopRange !== loopRange) {
        callbacksRef.current.onLoopStateSync(nextLoopEnabled, nextLoopRange);
      }
      publishCursor(startPos);
      engine.setLoop(nextLoopEnabled, nextLoopRange);
      const barObj = barsRef.current.find((b) => b.index === startPos.bar) ?? barsRef.current[startPos.bar];
      callbacksRef.current.onCursorUpdate({
        bar: startPos.bar,
        step: startPos.step,
        beat: deriveBeatFromStep(barObj, startPos.step),
        pass: lastIterationRef.current,
      });
      if (isPlaying) {
        lastIterationRef.current = 0;
        engine.start(startPos);
      }
    },
    [isPlaying, loopEnabled, loopRange, publishCursor],
  );

  const createDefaultLoop = useCallback(
    (preferredBar?: number) =>
      createDefaultTabLoopRange(bars, preferredBar ?? cursorPosRef.current?.bar ?? 0),
    [bars],
  );

  return useMemo(
    () => ({
      isPlaying,
      hasCursor,
      publishCursor,
      subscribeCursor,
      startOrResume,
      pause,
      stop,
      applyLoopChange,
      jumpToPos,
      createDefaultLoop,
    }),
    [
      applyLoopChange,
      createDefaultLoop,
      hasCursor,
      isPlaying,
      jumpToPos,
      pause,
      publishCursor,
      startOrResume,
      stop,
      subscribeCursor,
    ],
  );
}
