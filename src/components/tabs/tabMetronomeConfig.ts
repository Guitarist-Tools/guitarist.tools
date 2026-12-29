import {
  DEFAULT_TAB_METRONOME,
  isPosInLoopRange,
  type TabLoopRange,
  type TabMetronomeConfig,
  type TabPos,
} from '../../audio/guitarSynth';

/**
 * Builds the default tab-player / tab-builder metronome configuration with count-in enabled
 * independently of the in-playback click and replayed before every loop wrap.
 */
export function createTabLoopMetronomeConfig(opts: {
  readonly enabled: boolean;
  readonly beatsPerBar: number;
  readonly countInEnabled: boolean;
  readonly savedCountInBeats: number;
  readonly countInOnLoop?: boolean;
}): TabMetronomeConfig {
  return {
    ...DEFAULT_TAB_METRONOME,
    enabled: opts.enabled,
    beatsPerBar: opts.beatsPerBar,
    countInBeats: opts.countInEnabled ? Math.max(1, opts.savedCountInBeats || 4) : 0,
    countInWithoutClick: true,
    countInOnLoop: opts.countInOnLoop ?? true,
  };
}

/** Preserves tab loop count-in invariants across MetronomePopoverControl updates. */
export function preserveTabLoopMetronomeFlags(
  next: TabMetronomeConfig,
  defaultCountInOnLoop = true,
): TabMetronomeConfig {
  return {
    ...next,
    countInWithoutClick: true,
    countInOnLoop: next.countInOnLoop ?? defaultCountInOnLoop,
  };
}

/**
 * Updates `countInBeats` from a MetronomePopoverControl preset selection:
 * - When `countInWithoutClick` is enabled, keeps `value.enabled` unchanged so choosing a
 *   count-in does not forcibly enable the in-playback click track.
 * - Otherwise enables the metronome when selecting a positive count-in so count-in remains audible.
 */
export function applyCountInBeatsSelection(
  value: TabMetronomeConfig,
  countInBeats: number,
): TabMetronomeConfig {
  const clamped = Math.max(0, Math.min(16, Math.round(countInBeats)));
  return {
    ...value,
    enabled: value.countInWithoutClick ? value.enabled : clamped > 0 ? true : value.enabled,
    countInBeats: clamped,
  };
}

/**
 * Synchronizes a live loop-range update with `TabPlaybackEngine`. If the playhead is outside
 * the newly selected loop, snaps the cursor to `loopStart` and restarts playback WITH count-in
 * (no `skipCountIn`) so the player hears the loop count-in before entering the selection.
 */
export function syncLiveLoopRangeChange(opts: {
  readonly engine: {
    setLoop: (enabled: boolean, range: TabLoopRange | null) => void;
    start: (fromPos?: TabPos, startOpts?: { skipCountIn?: boolean }) => void;
  };
  readonly currentCursor: TabPos | null;
  readonly nextRange: TabLoopRange;
  readonly onResetMatch: () => void;
  readonly onPublishCursor: (pos: TabPos) => void;
}): boolean {
  opts.engine.setLoop(true, opts.nextRange);
  if (opts.currentCursor && !isPosInLoopRange(opts.currentCursor, opts.nextRange)) {
    opts.onResetMatch();
    const loopStart: TabPos = { bar: opts.nextRange.startBar, step: opts.nextRange.startStep };
    opts.onPublishCursor(loopStart);
    opts.engine.start(loopStart);
    return true;
  }
  return false;
}
