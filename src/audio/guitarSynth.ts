import { metronomeTone, type MetronomeSound } from '../domain/types';
import {
  getEffectiveBpmAtBar as writtenBpmAtBar,
  type DynamicLevel, type TabBar, type TabColumn, type TabNote,
} from '../domain/tabModel';
import { isBlankBar, nextNonBlankBar } from '../domain/tabBars';
import { buildPlaybackBarOrder } from '../domain/tabAuthoringOps';
import { METRONOME_BPM_RANGE, type StudioPulseState } from '../domain/studioMetronome';

const DYNAMIC_VELOCITY_MAP: Record<DynamicLevel, number> = {
  ppp: 0.36,
  pp: 0.48,
  p: 0.62,
  mp: 0.78,
  mf: 0.94,
  f: 1.08,
  ff: 1.24,
  fff: 1.38,
};
import { createDefaultPedalboard, type PedalboardConfig } from '../domain/pedalboard';
import {
  getSharedAudioContext,
  isAudioContextInterrupted,
  unlockAudioContextSynchronously,
} from './audioContext';
import { audioOutputTime, OutputCues, watchAudioClock } from './playbackClock';
import { acquirePlaybackOutput, releasePlaybackOutput } from './playbackOutput';
import { triggerMetronomeClick } from './clickSynth';
import { getGuitarDiSampleBank, type GuitarDiSampleBank } from './guitarSampleBank';
import type { InstrumentFamily } from '../domain/modes/types';
import { synthesizeBassPluckBuffer } from './bassSynth';
import { PedalboardAudioChain, synthesizeGuitarPluckBuffer } from './pedalboardGraph';

export type RigAuditionSample = 'chord' | 'riff' | 'bass';

export interface RigAuditionControls {
  /** Unlocks/warms Web Audio synchronously inside a user click gesture before async downloads. */
  prepare: () => void;
  /** Rebuilds the audio chain with `boardOverride` (if given) and plays the requested rig audition sample. */
  play: (sample: RigAuditionSample, boardOverride?: PedalboardConfig) => void;
  /** Stops any in-progress audition playback cleanly. */
  stop: () => void;
}

/**
 * Resolves whether a voice should synthesize as `'bass'` or `'guitar'`.
 * Explicit `forceBass` or per-track `trackInstrument` takes precedence over the global rig voicing
 * so multi-track Guitar + Bass playback stays authentic while Drop D / 7-str / 8-str guitar tabs keep guitar DI timbre.
 */
export function resolveTrackSynthInstrument(
  voicing: InstrumentFamily | undefined,
  trackInstrument?: InstrumentFamily,
  forceBass = false,
): InstrumentFamily {
  if (forceBass) return 'bass';
  if (trackInstrument === 'bass' || trackInstrument === 'guitar') return trackInstrument;
  return voicing === 'bass' ? 'bass' : 'guitar';
}

/**
 * Determines whether note synthesis should route through `synthesizeBassPluckBuffer` rather than
 * guitar DI samples/Karplus-Strong. Strictly follows rig voicing, track instrument, or an explicit
 * bass override so Drop D / 7-string / 8-string guitar riffs (`MIDI < 40`) keep authentic guitar DI timbre.
 */
export function shouldUseBassPluckSynth(
  voicing: InstrumentFamily | undefined,
  forceBass = false,
  trackInstrument?: InstrumentFamily,
): boolean {
  return resolveTrackSynthInstrument(voicing, trackInstrument, forceBass) === 'bass';
}

export interface BackingTabTrack {
  bars: TabBar[];
  volume: number;
  capo?: number;
  autoLetRing?: boolean;
  instrument?: InstrumentFamily;
}

export interface TabPos {
  bar: number;
  step: number;
}

export interface TabLoopRange {
  startBar: number;
  startStep: number;
  endBar: number;
  endStep: number;
}

export interface TabMetronomeConfig {
  /** Whether the metronome click track is active during tab playback. */
  enabled: boolean;
  /**
   * Number of metronome clicks per bar (`0` = Auto / match each bar's time signature,
   * `1..16` = explicit beat clicks per bar, e.g. 2, 3, 4, 6, 8).
   */
  beatsPerBar: number;
  /** Optional count-in clicks before playback enters the tab (`0` = off, or `1..32`). */
  countInBeats: number;
  /** When true, count-in clicks still play before bar 1 even if in-playback click is off. */
  countInWithoutClick?: boolean;
  /** When true, replay the count-in before every loop wrap in addition to the initial start. */
  countInOnLoop?: boolean;
}

export interface TabReaderPractice {
  /** Exercises can mark tempo in other units, e.g. a dotted quarter in 6/8. */
  readonly quartersPerBeat?: number;
  readonly sourceBpm: number;
  readonly countInBars: number;
  /** Pulse positions are fractions of the written bar, independent of the tab grid. */
  readonly pulsesForBar: (barIndex: number, iteration: number) => readonly {
    readonly fraction: number;
    readonly tick: number;
    readonly state: StudioPulseState;
  }[];
}

interface ReaderStep {
  bar: TabBar;
  step: number;
  iteration: number;
  start: number;
  duration: number;
}

export const DEFAULT_TAB_METRONOME: TabMetronomeConfig = {
  enabled: false,
  beatsPerBar: 4,
  countInBeats: 0,
};

const TAB_LOOKAHEAD_SEC = 0.15;
const TAB_SCHEDULER_INTERVAL_MS = 20;
const LATE_STEP_REANCHOR_TOLERANCE_SEC = 0.006;
const LATE_STEP_LEAD_SEC = 0.012;
const WAKE_GAP_LEAD_SEC = 0.06;

export interface ScheduledClickOffset {
  fracInStep: number;
  isAccent: boolean;
  beatNumber: number;
}

/**
 * Computes sample-accurate metronome clicks falling inside a single tab step `[stepInBar, stepInBar + 1)`
 * for any configured `clicksPerBar` (1..16), independent of whether the bar grid is 8th or 16th notes.
 */
export function getMetronomeClicksForStep(
  stepInBar: number,
  stepsPerBar: number,
  clicksPerBar: number,
): ScheduledClickOffset[] {
  const safeSteps = Math.max(1, stepsPerBar);
  const safeClicks = Math.max(1, Math.min(16, Math.round(clicksPerBar)));
  const fracStart = stepInBar / safeSteps;
  const fracEnd = (stepInBar + 1) / safeSteps;
  const eps = 1e-9;
  const out: ScheduledClickOffset[] = [];

  for (let k = 0; k < safeClicks; k++) {
    const clickFrac = k / safeClicks;
    if (clickFrac >= fracStart - eps && clickFrac < fracEnd - eps) {
      out.push({
        fracInStep: Math.max(0, (clickFrac - fracStart) * safeSteps),
        isAccent: k === 0,
        beatNumber: k + 1,
      });
    }
  }
  return out;
}

export interface ScheduledBackingColumn {
  column: TabColumn;
  fracInStep: number;
}

/**
 * Computes all backing-track columns falling inside the active track's step interval
 * `[stepInBar / activeStepsPerBar, (stepInBar + 1) / activeStepsPerBar)` so differing
 * `stepsPerBar` grids (e.g. 8 vs 16, or 12 vs 16) schedule every backing note at its exact offset.
 */
export function getBackingColumnsForStep(
  stepInBar: number,
  activeStepsPerBar: number,
  backingBar: Pick<TabBar, 'stepsPerBar' | 'columns'>,
): ScheduledBackingColumn[] {
  const safeActiveSteps = Math.max(1, activeStepsPerBar);
  const safeBackingSteps = Math.max(1, backingBar.stepsPerBar);
  const fracStart = stepInBar / safeActiveSteps;
  const fracEnd = (stepInBar + 1) / safeActiveSteps;
  const eps = 1e-9;
  const out: ScheduledBackingColumn[] = [];

  for (const btCol of backingBar.columns) {
    const btFrac = btCol.stepInBar / safeBackingSteps;
    if (btFrac >= fracStart - eps && btFrac < fracEnd - eps) {
      out.push({
        column: btCol,
        fracInStep: Math.max(0, (btFrac - fracStart) * safeActiveSteps),
      });
    }
  }
  return out;
}

export function compareTabPos(a: TabPos, b: TabPos): number {
  if (a.bar !== b.bar) return a.bar - b.bar;
  return a.step - b.step;
}

export function normalizeLoopRange(a: TabPos, b: TabPos): TabLoopRange {
  if (compareTabPos(a, b) <= 0) {
    return { startBar: a.bar, startStep: a.step, endBar: b.bar, endStep: b.step };
  }
  return { startBar: b.bar, startStep: b.step, endBar: a.bar, endStep: a.step };
}

export function isPosInLoopRange(pos: TabPos, range: TabLoopRange): boolean {
  return (
    compareTabPos(pos, { bar: range.startBar, step: range.startStep }) >= 0 &&
    compareTabPos(pos, { bar: range.endBar, step: range.endStep }) <= 0
  );
}

export interface SeekLoopDecision {
  startPos: TabPos;
  nextLoopEnabled: boolean;
  nextLoopRange: TabLoopRange | null;
}

/**
 * Resolves how clicking/seeking to `pos` interacts with loop mode:
 * - Loop off or no range yet: plays from `pos`, keeping loop state unchanged.
 * - Inside loop range: plays from `pos` and wraps within `loopRange`.
 * - Before loop start: plays from `pos` as a lead-in into `loopRange`, then loops it.
 * - After loop end: exits loop mode cleanly so playback continues forward from `pos`
 *   instead of snapping back to an earlier loop.
 */
export function resolveSeekWithLoop(
  pos: TabPos,
  loopEnabled: boolean,
  loopRange: TabLoopRange | null,
): SeekLoopDecision {
  if (!loopEnabled || !loopRange) {
    return { startPos: pos, nextLoopEnabled: loopEnabled, nextLoopRange: loopRange };
  }
  const endPos: TabPos = { bar: loopRange.endBar, step: loopRange.endStep };
  if (compareTabPos(pos, endPos) > 0) {
    return { startPos: pos, nextLoopEnabled: false, nextLoopRange: null };
  }
  return { startPos: pos, nextLoopEnabled: true, nextLoopRange: loopRange };
}

/**
 * Keeps `curOrderIdx` aligned with `targetBar` in an expanded `playbackOrder`, preferring
 * the current or next forward occurrence so clearing a multi-bar loop never jumps backward.
 */
export function resolvePlaybackOrderIndex(
  playbackOrder: readonly number[],
  currentOrderIdx: number,
  targetBar: number,
): number {
  if (playbackOrder.length === 0) return 0;
  if (
    currentOrderIdx >= 0 &&
    currentOrderIdx < playbackOrder.length &&
    playbackOrder[currentOrderIdx] === targetBar
  ) {
    return currentOrderIdx;
  }
  const forwardStart = Math.max(0, Math.min(playbackOrder.length, currentOrderIdx));
  const forwardIdx = playbackOrder.indexOf(targetBar, forwardStart);
  if (forwardIdx >= 0) return forwardIdx;
  const firstIdx = playbackOrder.indexOf(targetBar);
  return firstIdx >= 0 ? firstIdx : 0;
}

/**
 * Resolves where Play/Space begins from stopped state:
 * - Active loop range: starts from `activeCursor` if placed inside or before the loop
 *   (so clicking a spot while stopped plays from there), otherwise starts at `loopRange.start`.
 * - Otherwise: starts from `activeCursor` if set, or from `{ bar: 0, step: 0 }`.
 */
export function resolvePlayStartPos(
  activeCursor: TabPos | null,
  loopEnabled: boolean,
  loopRange: TabLoopRange | null,
): TabPos {
  if (loopEnabled && loopRange) {
    if (
      activeCursor &&
      compareTabPos(activeCursor, { bar: loopRange.endBar, step: loopRange.endStep }) <= 0
    ) {
      return activeCursor;
    }
    return { bar: loopRange.startBar, step: loopRange.startStep };
  }
  return activeCursor ?? { bar: 0, step: 0 };
}

interface ActiveVoiceHandle {
  env: GainNode;
  src: AudioBufferSourceNode;
  startTime: number;
  extraNodes?: AudioNode[];
}

function fadeOutGainSmoothly(param: AudioParam, now: number, fadeSec: number): void {
  const paramWithHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
    paramWithHold.cancelAndHoldAtTime(now);
  } else {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
  }
  param.linearRampToValueAtTime(0, now + Math.max(0.003, fadeSec));
}

export interface NoteGainEnvelopeOptions {
  readonly gainParam: AudioParam;
  readonly currentTime: number;
  readonly startTime: number;
  readonly holdDur: number;
  readonly releaseStart: number;
  readonly gainLevel: number;
  readonly isLegato: boolean;
  readonly fade?: TabNote['fade'];
}

/**
 * Schedules a strictly chronological Web Audio gain envelope clamped within
 * `[startTime, startTime + holdDur + 0.026]` so short notes never schedule out-of-order ramps.
 */
export function scheduleNoteGainEnvelope({
  gainParam,
  currentTime,
  startTime,
  holdDur,
  releaseStart,
  gainLevel,
  isLegato,
  fade,
}: NoteGainEnvelopeOptions): void {
  const safeHoldDur = Math.max(0.01, holdDur);
  const expReleaseEnd = startTime + safeHoldDur + 0.018;
  const noteEnd = startTime + safeHoldDur + 0.026;
  const safeReleaseStart = Math.max(
    startTime + 0.004,
    Math.min(releaseStart, expReleaseEnd - 0.002),
  );
  const fadeWindow = safeReleaseStart - startTime;

  if (currentTime < startTime) {
    gainParam.setValueAtTime(0, currentTime);
  }
  gainParam.setValueAtTime(0, startTime);

  if (fade === 'in') {
    const fadeInEnd = Math.min(safeReleaseStart, startTime + Math.max(0.08, safeHoldDur * 0.78));
    gainParam.linearRampToValueAtTime(gainLevel, fadeInEnd);
    if (fadeInEnd < safeReleaseStart) {
      gainParam.setValueAtTime(gainLevel, safeReleaseStart);
    }
  } else if (fade === 'out') {
    const attackEnd = startTime + Math.min(0.004, fadeWindow * 0.5);
    gainParam.linearRampToValueAtTime(gainLevel, attackEnd);
    gainParam.linearRampToValueAtTime(0.01, safeReleaseStart);
  } else if (fade === 'swell') {
    const desiredPeakOffset = Math.max(0.06, safeHoldDur * 0.5);
    const peakOffset = desiredPeakOffset < fadeWindow * 0.85 ? desiredPeakOffset : fadeWindow * 0.55;
    gainParam.linearRampToValueAtTime(gainLevel, startTime + peakOffset);
    gainParam.linearRampToValueAtTime(0.01, safeReleaseStart);
  } else {
    const attackEnd = startTime + Math.min(isLegato ? 0.008 : 0.002, fadeWindow * 0.5);
    gainParam.linearRampToValueAtTime(gainLevel, attackEnd);
    if (attackEnd < safeReleaseStart) {
      gainParam.setValueAtTime(gainLevel, safeReleaseStart);
    }
  }

  gainParam.exponentialRampToValueAtTime(0.0005, expReleaseEnd);
  gainParam.linearRampToValueAtTime(0, noteEnd);
}

/** Each continuation uses its own bar's clock. A missing time marks the end
 * of the selected study range or a jump in the score's playback order. */
export function tiedDurationSec(
  bars: readonly TabBar[], position: TabPos, note: TabNote,
  stepSeconds: (bar: TabBar) => number | undefined,
  loopEnd?: TabPos,
): number {
  let { bar: index, step } = position;
  let duration = Math.max(1, note.durationSteps ?? 1);
  let seconds = 0;
  while (index < bars.length) {
    const bar = bars[index]!;
    const rate = stepSeconds(bar);
    if (rate === undefined || bar.stepsPerBar < 1) break;
    const end = loopEnd?.bar === index ? loopEnd.step + 1 : Infinity;
    seconds += Math.max(0, Math.min(duration, end - step)) * rate;
    step += duration;
    if (step >= end || step > bar.stepsPerBar) break;
    if (step === bar.stepsPerBar) { step = 0; index++; }
    const next = bars[index];
    const col = next?.columns[step];
    if (!next || !col) break;
    // Imported scores can use blank sustain-only measures when bridged into an explicit tie.
    if (step === 0 && isBlankBar(next)) {
      const after = bars[nextNonBlankBar(bars, index)];
      const hasTiedContinuation = after?.columns[0]?.notes.some(
        (n) => n.tied && n.stringIndex === note.stringIndex && n.fret === note.fret,
      );
      if (!hasTiedContinuation) break;
      duration = next.stepsPerBar;
      continue;
    }
    const tie = col.notes.find(n => n.tied && n.stringIndex === note.stringIndex && n.fret === note.fret);
    if (!tie) break;
    duration = Math.max(1, tie.durationSteps ?? 1);
  }
  return seconds;
}

/**
 * Lookahead Web Audio Guitar Tab Playback Engine powered by real CC0-1.0 48 kHz dry DI electric
 * guitar multi-samples (with Karplus-Strong fallback), dual-mono stereo double-tracking,
 * Neural Amp Modeler (NAM WASM) + real `.wav` Cab IRs, and note-to-note drag looping.
 */
export class TabPlaybackEngine {
  private ctx: AudioContext | null = null;
  private chain: PedalboardAudioChain | null = null;
  /** Lightweight zero-NAM secondary bus for synchronized multi-track backing playback. */
  private secondaryGate: GainNode | null = null;
  private secondaryMaster: GainNode | null = null;
  private secondaryBassIn: AudioNode | null = null;
  private secondaryGuitarIn: AudioNode | null = null;
  private secondaryNodes: AudioNode[] = [];
  private clickBus: GainNode | null = null;
  private sampleBank: GuitarDiSampleBank | null = null;
  private pluckCache = new Map<string, AudioBuffer>();
  private activeStringVoices = new Map<number, ActiveVoiceHandle[]>();
  private liveVoices = new Set<ActiveVoiceHandle>();
  private pickStrokeCount = 0;
  private lastBoardSig = '';

  private bars: TabBar[] = [];
  private backingTracks: BackingTabTrack[] = [];
  private activeTrackInstrument: InstrumentFamily | undefined = undefined;
  private activeTrackMuted = false;
  private capo = 0;
  private autoLetRing = false;
  private baseBpm = 120;
  private speedRatio = 1.0;
  private pedalboard: PedalboardConfig = createDefaultPedalboard();
  private volume = 0.82;
  private metronome: TabMetronomeConfig = { ...DEFAULT_TAB_METRONOME };
  private metronomeSound: MetronomeSound = 'woodblock';
  private metronomeAccentSound?: MetronomeSound;
  private readerPractice?: TabReaderPractice;
  private practiceSteps: ReaderStep[] = [];
  private practiceAttacks: Parameters<TabPlaybackEngine['pluckMidi']>[] = [];
  private practiceTimers = new OutputCues();
  private practiceBus: GainNode | null = null;
  private loopEnabled = false;
  private loopRange: TabLoopRange | null = null;

  private isPlaying = false;
  private studyGateOpen = false;
  private studyBarSeconds?: ReadonlyMap<number, number>;
  private attackAtStart = false;
  private startSessionId = 0;
  private previewSessionId = 0;
  private previewGateTimer: number | null = null;
  private stalled?: () => boolean;
  private retried = false;
  private healthyClockAfter = Infinity;
  private restartAt?: { position: TabPos; iteration: number; countIn: boolean; order: number };
  private endAt?: number;
  private loopIteration = 0;
  private playbackOrder: number[] = [];
  private curOrderIdx = 0;
  private curBar = 0;
  private curStep = 0;
  private nextStepTime = 0;
  private timerId: number | null = null;
  private uiTimers = new OutputCues();

  public onCursor:
    | ((barIndex: number, stepInBar: number, column: TabColumn, iteration: number) => void)
    | null = null;
  public onColumnScheduled:
    | ((column: TabColumn, expectedOutputAtMs: number, iteration: number) => void)
    | null = null;
  public onCountInBeat: ((beat: number | null, total: number, targetBar?: number, targetStep?: number, iteration?: number) => void) | null = null;
  public onPracticeTick: ((tick: number) => void) | null = null;
  public onEnded: ((reason?: 'error') => void) | null = null;
  public onError: ((message: string) => void) | null = null;
  public onNamStatus: ((status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) | null = null;

  public configure(opts: {
    bars: TabBar[];
    studyBarSeconds?: ReadonlyMap<number, number>;
    backingTracks?: BackingTabTrack[];
    activeTrackInstrument?: InstrumentFamily;
    activeTrackMuted?: boolean;
    capo?: number;
    autoLetRing?: boolean;
    baseBpm: number;
    speedRatio: number;
    pedalboard: PedalboardConfig;
    volume: number;
    clickEnabled?: boolean;
    metronome?: TabMetronomeConfig;
    metronomeSound?: MetronomeSound;
    metronomeAccentSound?: MetronomeSound;
    readerPractice?: TabReaderPractice;
    loopEnabled: boolean;
    loopRange: TabLoopRange | null;
  }): void {
    this.bars = opts.bars;
    this.playbackOrder = buildPlaybackBarOrder(opts.bars);
    this.backingTracks = opts.backingTracks ?? [];
    this.activeTrackInstrument = opts.activeTrackInstrument;
    this.activeTrackMuted = Boolean(opts.activeTrackMuted);
    this.capo = Math.max(0, Math.min(12, Math.round(opts.capo ?? 0)));
    this.autoLetRing = Boolean(opts.autoLetRing);
    const previousPractice = this.readerPractice;
    const previousSound = this.metronomeSound;
    const previousAccentSound = this.metronomeAccentSound;
    const previousClick = this.metronome.enabled;
    this.readerPractice = opts.readerPractice;
    const bounds = opts.readerPractice ? { min: 20, max: 400 } : METRONOME_BPM_RANGE;
    this.baseBpm = Math.max(bounds.min, Math.min(bounds.max, opts.baseBpm));
    this.speedRatio = Math.max(0.25, Math.min(1.5, opts.speedRatio));
    this.pedalboard = opts.pedalboard;
    this.volume = Math.max(0, Math.min(1, opts.volume));
    if (opts.metronomeSound) {
      this.metronomeSound = opts.metronomeSound;
    }
    this.metronomeAccentSound = opts.metronomeAccentSound;
    if (opts.metronome) {
      this.metronome = {
        enabled: opts.metronome.enabled,
        beatsPerBar: Math.max(0, Math.min(16, Math.round(opts.metronome.beatsPerBar))),
        countInBeats: Math.max(0, Math.min(32, Math.round(opts.metronome.countInBeats))),
        countInWithoutClick: Boolean(opts.metronome.countInWithoutClick),
        countInOnLoop: Boolean(opts.metronome.countInOnLoop),
      };
    } else if (opts.clickEnabled !== undefined) {
      this.metronome = { enabled: opts.clickEnabled, beatsPerBar: 0, countInBeats: 0 };
    }
    if (previousPractice && this.isPlaying && this.ctx && (
      previousPractice.pulsesForBar !== this.readerPractice?.pulsesForBar ||
      previousSound !== this.metronomeSound || previousAccentSound !== this.metronomeAccentSound ||
      previousClick !== this.metronome.enabled
    )) {
      // Slow steps can contain seconds of queued pulses. Leave notes and count-ins alone.
      this.clearPracticePulses();
      const now = this.ctx.currentTime;
      for (const step of this.practiceSteps) this.schedulePracticePulses(step, now);
    }
    this.loopEnabled = opts.loopEnabled;
    this.loopRange = opts.loopRange ? this.clampLoopRange(opts.loopRange) : null;
    if (this.isPlaying) {
      this.curOrderIdx = resolvePlaybackOrderIndex(
        this.playbackOrder,
        this.curOrderIdx,
        this.curBar,
      );
    }
    this.studyBarSeconds = opts.studyBarSeconds;
    if (this.readerPractice && this.activeTrackMuted) {
      // A driven amp can produce sound even with no scheduled notes.
      this.chokeAllStrings();
      this.disposeGuitarChain();
      return;
    }
    if (this.readerPractice && !this.isPlaying) return;
    if (this.readerPractice && this.ctx && !this.chain) {
      this.openPlaybackGate();
      const now = this.ctx.currentTime;
      for (const attack of this.practiceAttacks) {
        if (attack[1] > now) this.pluckMidi(...attack);
      }
    } else {
      this.syncPedalboardAudio();
    }
  }

  /** Synchronously updates loop bounds so an immediate `start(pos)` sees the latest loop state. */
  public setLoop(loopEnabled: boolean, loopRange: TabLoopRange | null): void {
    this.loopEnabled = loopEnabled;
    this.loopRange = loopRange ? this.clampLoopRange(loopRange) : null;
    if (this.isPlaying) {
      this.curOrderIdx = resolvePlaybackOrderIndex(
        this.playbackOrder,
        this.curOrderIdx,
        this.curBar,
      );
    }
  }

  private clampLoopRange(range: TabLoopRange): TabLoopRange | null {
    if (this.bars.length === 0) return null;
    const maxBar = this.bars.length - 1;
    const startBar = Math.max(0, Math.min(maxBar, range.startBar));
    const endBar = Math.max(0, Math.min(maxBar, range.endBar));
    const startMaxStep = Math.max(0, (this.bars[startBar]?.stepsPerBar ?? 8) - 1);
    const endMaxStep = Math.max(0, (this.bars[endBar]?.stepsPerBar ?? 8) - 1);
    return normalizeLoopRange(
      { bar: startBar, step: Math.max(0, Math.min(startMaxStep, range.startStep)) },
      { bar: endBar, step: Math.max(0, Math.min(endMaxStep, range.endStep)) },
    );
  }

  public start(fromPos?: TabPos, opts?: { skipCountIn?: boolean }): void {
    this.retried = false;
    this.loopIteration = 0;
    this.play(fromPos, opts?.skipCountIn);
  }

  private play(fromPos?: TabPos, skipCountIn = false, order?: number): void {
    if (this.bars.length === 0) return;
    this.stop();
    const session = ++this.startSessionId;
    void (async () => {
      try {
        const ctx = acquirePlaybackOutput(this);
        unlockAudioContextSynchronously(ctx);
        this.ensureAudioGraph(ctx);
        // A muted backing track must not hold the click behind model and sample loading.
        if (!this.activeTrackMuted || this.backingTracks.length) {
          await Promise.all([
            this.awaitWithCap(this.chain?.waitUntilReady(), 4000),
            this.awaitWithCap(this.sampleBank?.preload(), 900),
          ]);
        }
        if (session !== this.startSessionId) return;
        const readyAt = ctx.currentTime;
        if (!(await this.waitForRunningAudioClock(session))) {
          if (session === this.startSessionId) this.recoverClock(fromPos, skipCountIn);
          return;
        }
        if (session !== this.startSessionId || this.ctx !== ctx) return;

        const startPos: TabPos =
          fromPos ??
          (this.loopEnabled && this.loopRange
            ? { bar: this.loopRange.startBar, step: this.loopRange.startStep }
            : { bar: 0, step: 0 });

        const clampedBar = Math.max(0, Math.min(this.bars.length - 1, startPos.bar));
        const maxStep = Math.max(0, (this.bars[clampedBar]?.stepsPerBar ?? 8) - 1);
        this.playbackOrder = buildPlaybackBarOrder(this.bars);
        const foundOrderIdx = order !== undefined && this.playbackOrder[order] === clampedBar
          ? order : this.playbackOrder.indexOf(clampedBar);
        this.curOrderIdx = foundOrderIdx >= 0 ? foundOrderIdx : 0;
        this.curBar = clampedBar;
        this.curStep = Math.max(0, Math.min(maxStep, startPos.step));
        this.attackAtStart = true;
        this.restartAt = { position: startPos, iteration: this.loopIteration, countIn: !skipCountIn, order: this.curOrderIdx };
        this.isPlaying = true;
        this.stalled = watchAudioClock(ctx);
        this.openPlaybackGate();
        this.setSecondaryBusGate(true, 0.008);
        const clickBus = ctx.createGain();
        clickBus.gain.setValueAtTime(1, ctx.currentTime);
        clickBus.connect(ctx.destination);
        this.clickBus = clickBus;
        const t0 = Math.max(readyAt + 0.06, ctx.currentTime + 0.04);
        this.healthyClockAfter = t0 + 0.25;
        this.nextStepTime = skipCountIn ? t0 : this.scheduleCountInAt(t0, clampedBar);
        if (this.nextStepTime === t0) this.onCountInBeat?.(null, 0);
        this.scheduleLoop();
      } catch (err) {
        // Let the caller finish setting the transport to Playing, even if
        // context creation failed synchronously inside the Play gesture.
        await Promise.resolve();
        if (session === this.startSessionId) {
          this.stop();
          const detail = err instanceof Error ? err.message : 'Unable to start audio playback.';
          this.onError?.(detail);
          this.onEnded?.('error');
        }
      }
    })();
  }

  private recoverClock(fromPos?: TabPos, skipCountIn = false): void {
    const restart = this.restartAt;
    this.clearPlayback(true);
    if (this.retried) {
      this.onError?.('Audio output could not resume. Tap Play again to retry.');
      this.onEnded?.('error');
      return;
    }
    this.retried = true;
    if (restart) this.loopIteration = restart.iteration;
    this.play(restart?.position ?? fromPos, restart ? !restart.countIn : skipCountIn, restart?.order);
  }

  public stop(): void {
    this.clearPlayback(false);
  }

  private clearPreviewTimer(): void {
    if (this.previewGateTimer !== null) {
      window.clearTimeout(this.previewGateTimer);
      this.previewGateTimer = null;
    }
  }

  /** Stops any in-flight chord preview audition and closes the gate if transport is idle. */
  public stopPreview(): void {
    this.previewSessionId++;
    this.clearPreviewTimer();
    if (!this.isPlaying) {
      this.chokeAllStrings();
      this.chain?.setOutputGate(false, 0.02);
    }
  }

  private clearPlayback(stalled: boolean): void {
    this.startSessionId++;
    this.previewSessionId++;
    this.clearPreviewTimer();
    this.stalled = undefined;
    this.healthyClockAfter = Infinity;
    this.restartAt = undefined;
    this.endAt = undefined;
    this.isPlaying = false;
    this.onCountInBeat?.(null, 0);
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.uiTimers.clear();
    this.clearPracticePulses();
    this.practiceSteps = [];
    this.practiceAttacks = [];
    if (this.clickBus) {
      try {
        if (this.ctx) {
          this.clickBus.gain.cancelScheduledValues(this.ctx.currentTime);
          this.clickBus.gain.setValueAtTime(0, this.ctx.currentTime);
        }
        this.clickBus.disconnect();
      } catch {
        // Ignore if AudioContext is already closed
      }
      this.clickBus = null;
    }
    // Smoothly fade both output gates before choking voices so NAM / reverb / backing tails never pop
    this.studyGateOpen = false;
    this.chain?.setOutputGate(false, 0.018);
    this.setSecondaryBusGate(false, 0.018);
    this.chokeAllStrings();
    releasePlaybackOutput(this, stalled);
  }

  private chokeAllStrings(): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const voice of this.liveVoices) {
      try {
        if (voice.startTime > now + 0.002) {
          // Future lookahead note that hasn't started yet: silence and cancel cleanly before onset
          voice.env.gain.cancelScheduledValues(now);
          voice.env.gain.setValueAtTime(0, now);
          voice.src.stop(now);
          voice.env.disconnect();
        } else {
          fadeOutGainSmoothly(voice.env.gain, now, 0.014);
          voice.src.stop(now + 0.02);
        }
        if (voice.extraNodes) {
          for (const node of voice.extraNodes) {
            if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
              try {
                (node as OscillatorNode).stop(now + 0.02);
              } catch {
                // Already stopped
              }
            }
          }
        }
      } catch {
        // Ignore already-stopped source
      }
    }
    this.liveVoices.clear();
    this.activeStringVoices.clear();
  }

  public dispose(): void {
    this.stop();
    this.studyGateOpen = false;
    this.studyBarSeconds = undefined;
    this.disposeAudioGraph();
  }

  private disposeAudioGraph(): void {
    this.disposeGuitarChain();
    this.ctx = null;
    this.disposeSecondaryBus();
    this.pluckCache.clear();
  }

  private disposeGuitarChain(): void {
    this.chain?.dispose();
    this.chain = null;
    this.sampleBank = null;
  }

  private setSecondaryBusGate(open: boolean, rampSec: number): void {
    if (!this.ctx || !this.secondaryGate) return;
    const now = this.ctx.currentTime;
    const param = this.secondaryGate.gain;
    const target = open ? 1 : 0;
    const paramWithHold = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
      paramWithHold.cancelAndHoldAtTime(now);
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
    }
    param.linearRampToValueAtTime(target, now + Math.max(0.004, rampSec));
  }

  private ensureSecondaryBus(): void {
    if (!this.ctx || this.secondaryMaster) return;
    const ctx = this.ctx;
    const gate = ctx.createGain();
    gate.gain.setValueAtTime(1, ctx.currentTime);
    const master = ctx.createGain();
    master.gain.setValueAtTime(this.volume * 0.85, ctx.currentTime);

    const nodes: AudioNode[] = [gate, master];
    let tail: AudioNode = master;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 3;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;
      master.connect(comp);
      tail = comp;
      nodes.push(comp);
    }
    gate.connect(master);
    tail.connect(ctx.destination);

    // Lightweight zero-NAM EQ voicing for backing bass (25 Hz HPF + warm low shelf + 2.8 kHz LPF)
    if (typeof ctx.createBiquadFilter === 'function') {
      const bassHp = ctx.createBiquadFilter();
      bassHp.type = 'highpass';
      bassHp.frequency.value = 25;
      bassHp.Q.value = 0.707;
      const bassBody = ctx.createBiquadFilter();
      bassBody.type = 'lowshelf';
      bassBody.frequency.value = 85;
      bassBody.gain.value = 2.5;
      const bassLp = ctx.createBiquadFilter();
      bassLp.type = 'lowpass';
      bassLp.frequency.value = 2800;
      bassLp.Q.value = 0.75;
      bassHp.connect(bassBody);
      bassBody.connect(bassLp);
      bassLp.connect(gate);
      this.secondaryBassIn = bassHp;
      nodes.push(bassHp, bassBody, bassLp);

      // Lightweight zero-NAM EQ voicing for backing guitar (90 Hz HPF + warm cab-style 4.2 kHz LPF)
      const gtrHp = ctx.createBiquadFilter();
      gtrHp.type = 'highpass';
      gtrHp.frequency.value = 90;
      gtrHp.Q.value = 0.707;
      const gtrLp = ctx.createBiquadFilter();
      gtrLp.type = 'lowpass';
      gtrLp.frequency.value = 4200;
      gtrLp.Q.value = 0.85;
      gtrHp.connect(gtrLp);
      gtrLp.connect(gate);
      this.secondaryGuitarIn = gtrHp;
      nodes.push(gtrHp, gtrLp);
    } else {
      this.secondaryBassIn = gate;
      this.secondaryGuitarIn = gate;
    }

    this.secondaryGate = gate;
    this.secondaryMaster = master;
    this.secondaryNodes = nodes;
  }

  private disposeSecondaryBus(): void {
    for (const node of this.secondaryNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.secondaryNodes = [];
    this.secondaryGate = null;
    this.secondaryMaster = null;
    this.secondaryBassIn = null;
    this.secondaryGuitarIn = null;
  }

  public previewNote(note: TabNote): void {
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    unlockAudioContextSynchronously(this.ctx);
    void (async () => {
      try {
        if (this.ctx && (isAudioContextInterrupted(this.ctx.state) || this.ctx.state !== 'running')) {
          await this.awaitWithCap(this.ctx.resume(), 1200);
        }
        await Promise.all([
          this.awaitWithCap(this.chain?.waitUntilReady(), 3000),
          this.awaitWithCap(this.sampleBank?.preload(), 700),
        ]);
        if (!this.ctx || !this.chain) return;
        this.chain.setOutputGate(true, 0.006);
        this.pluckMidi(
          note.midiNote,
          this.ctx.currentTime + 0.015,
          1.15,
          note.technique,
          undefined,
          1.0,
          undefined,
          false,
          this.activeTrackInstrument,
        );
      } catch {
        // Preview failures are non-fatal during tab authoring.
      }
    })();
  }

  public previewChord(midiNotes: readonly number[]): void {
    const pitches = [...midiNotes]
      .filter(Number.isFinite)
      .map((midi) => Math.max(0, Math.min(127, midi + this.capo)))
      .sort((a, b) => a - b);
    if (pitches.length === 0) return;
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    const sessionId = ++this.previewSessionId;
    this.clearPreviewTimer();
    if (!this.isPlaying) this.chokeAllStrings();
    unlockAudioContextSynchronously(this.ctx);
    void (async () => {
      try {
        if (this.ctx && (isAudioContextInterrupted(this.ctx.state) || this.ctx.state !== 'running')) {
          await this.awaitWithCap(this.ctx.resume(), 1200);
        }
        await Promise.all([
          this.awaitWithCap(this.chain?.waitUntilReady(), 3000),
          this.awaitWithCap(this.sampleBank?.preload(), 700),
        ]);
        if (sessionId !== this.previewSessionId || !this.ctx || !this.chain || this.isPlaying) return;
        this.chain.setOutputGate(true, 0.006);
        const t0 = this.ctx.currentTime + 0.015;
        pitches.forEach((midi, idx) => {
          this.pluckMidi(
            midi,
            t0 + idx * 0.018,
            1.35,
            undefined,
            idx,
            0.9,
            undefined,
            false,
            this.activeTrackInstrument,
          );
        });
        const gateCloseMs = pitches.length * 18 + 1450;
        this.previewGateTimer = window.setTimeout(() => {
          this.previewGateTimer = null;
          if (sessionId === this.previewSessionId && !this.isPlaying) {
            this.chain?.setOutputGate(false, 0.03);
          }
        }, gateCloseMs);
      } catch {
        // Chord preview failures are non-fatal during tab authoring.
      }
    })();
  }

  /**
   * Synchronously initializes and unlocks the target (or shared) AudioContext inside a user gesture
   * so an audition or external study transport is never blocked by autoplay policies.
   */
  public prepareAudio(targetCtx?: AudioContext): void {
    this.ensureAudioGraph(targetCtx);
    if (!this.ctx) return;
    unlockAudioContextSynchronously(this.ctx);
    if (this.ctx.state !== 'running') {
      void this.ctx.resume?.().catch?.(() => {});
    }
  }

  /**
   * Plays a built-in rig audition sample (`chord`, `riff`, or `bass`), optionally applying an
   * updated `PedalboardConfig` synchronously so newly registered TONE3000 audition models load
   * before the first note without waiting for React effect flushes.
   */
  public auditionSample(kind: RigAuditionSample, boardOverride?: PedalboardConfig): void {
    if (boardOverride) {
      this.pedalboard = boardOverride;
      if (this.chain) {
        this.syncPedalboardAudio();
      }
    }
    if (kind === 'bass') {
      this.auditionBassGroove();
    } else if (kind === 'chord') {
      this.auditionCleanChord();
    } else {
      this.auditionMetalRiff();
    }
  }

  /** Strums a realistic open E-minor guitar chord to audition clean & ambient NAM rigs live. */
  public auditionCleanChord(): void {
    this.stop();
    const session = ++this.startSessionId;
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    unlockAudioContextSynchronously(this.ctx);
    void (async () => {
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
      await Promise.all([
        this.awaitWithCap(this.chain?.waitUntilReady(), 4000),
        this.awaitWithCap(this.sampleBank?.preload(), 900),
      ]);
      await new Promise((resolve) => window.setTimeout(resolve, 45));
      if (session !== this.startSessionId) return;
      if (!(await this.waitForRunningAudioClock(session)) || !this.ctx || !this.chain) return;
      this.chain.setOutputGate(true, 0.008);
      const t0 = this.ctx.currentTime + 0.09;
      const emStrings = [40, 47, 52, 55, 59, 64]; // E2, B2, E3, G3, B3, E4
      emStrings.forEach((midi, idx) => {
        this.pluckMidi(midi, t0 + idx * 0.028, 1.65);
      });
    })();
  }

  /** Plays a short metal power-chord gallop riff to audition NAM high-gain amp & cab tightness. */
  public auditionMetalRiff(): void {
    this.stop();
    const session = ++this.startSessionId;
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    unlockAudioContextSynchronously(this.ctx);
    void (async () => {
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
      await Promise.all([
        this.awaitWithCap(this.chain?.waitUntilReady(), 4000),
        this.awaitWithCap(this.sampleBank?.preload(), 900),
      ]);
      await new Promise((resolve) => window.setTimeout(resolve, 45));
      if (session !== this.startSessionId) return;
      if (!(await this.waitForRunningAudioClock(session)) || !this.ctx || !this.chain) return;
      this.chain.setOutputGate(true, 0.008);
      const t0 = this.ctx.currentTime + 0.09;
      const step = 0.125;
      const events: Array<{ at: number; notes: Array<{ midi: number; str: number }>; dur: number; pm?: boolean }> = [
        { at: 0, notes: [{ midi: 40, str: 5 }, { midi: 47, str: 4 }], dur: 0.22 },
        { at: step * 2, notes: [{ midi: 40, str: 5 }], dur: 0.11, pm: true },
        { at: step * 3, notes: [{ midi: 40, str: 5 }], dur: 0.11, pm: true },
        { at: step * 4, notes: [{ midi: 43, str: 5 }, { midi: 50, str: 4 }], dur: 0.24 },
        { at: step * 6, notes: [{ midi: 45, str: 5 }, { midi: 52, str: 4 }], dur: 0.26 },
        { at: step * 8, notes: [{ midi: 40, str: 5 }, { midi: 47, str: 4 }, { midi: 52, str: 3 }], dur: 0.95 },
      ];
      for (const ev of events) {
        for (const n of ev.notes) {
          this.pluckMidi(n.midi, t0 + ev.at, ev.dur, ev.pm ? 'pm' : undefined, n.str);
        }
      }
    })();
  }

  /** Plays a syncopated E-minor fingerstyle bass groove (E1–E2) to audition bass rigs & cab low-end. */
  public auditionBassGroove(): void {
    this.stop();
    const session = ++this.startSessionId;
    this.ensureAudioGraph();
    if (!this.ctx || !this.chain) return;
    unlockAudioContextSynchronously(this.ctx);
    void (async () => {
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
      await this.awaitWithCap(this.chain?.waitUntilReady(), 4000);
      await new Promise((resolve) => window.setTimeout(resolve, 45));
      if (session !== this.startSessionId) return;
      if (!(await this.waitForRunningAudioClock(session)) || !this.ctx || !this.chain) return;
      this.chain.setOutputGate(true, 0.008);
      const t0 = this.ctx.currentTime + 0.09;
      const step = 0.16;
      const groove: Array<{ at: number; midi: number; str: number; dur: number; pm?: boolean }> = [
        { at: 0, midi: 28, str: 3, dur: 0.30 }, // E1
        { at: step * 2, midi: 28, str: 3, dur: 0.14, pm: true }, // muted E1
        { at: step * 3, midi: 31, str: 3, dur: 0.24 }, // G1
        { at: step * 5, midi: 33, str: 2, dur: 0.26 }, // A1
        { at: step * 7, midi: 35, str: 2, dur: 0.28 }, // B1
        { at: step * 9, midi: 40, str: 1, dur: 0.32 }, // E2 octave
        { at: step * 11, midi: 35, str: 2, dur: 0.18 }, // B1
        { at: step * 12, midi: 28, str: 3, dur: 0.95 }, // E1 root ring
      ];
      for (const ev of groove) {
        this.pluckMidi(
          ev.midi,
          t0 + ev.at,
          ev.dur,
          ev.pm ? 'pm' : undefined,
          ev.str,
          1.0,
          undefined,
          true,
        );
      }
    })();
  }

  private async awaitWithCap(promise: Promise<unknown> | undefined, maxMs: number): Promise<void> {
    if (!promise) return;
    let timerId: number | undefined;
    try {
      await Promise.race([
        promise.catch(() => undefined),
        new Promise<void>((resolve) => {
          timerId = window.setTimeout(resolve, maxMs);
        }),
      ]);
    } finally {
      if (timerId !== undefined) window.clearTimeout(timerId);
    }
  }

  // Check progress even for a warm WebView. resume() can hang or report
  // "running" while currentTime remains frozen at the last rendered sample.
  // Replacement contexts get a wider budget and periodic resume() nudges so
  // macOS sleep-wake or USB audio clock negotiation (>750 ms) can finish.
  private async waitForRunningAudioClock(session: number): Promise<boolean> {
    const ctx = this.ctx;
    if (session !== this.startSessionId || !ctx) return false;
    const initial = ctx.currentTime;
    const budgetMs = this.retried ? 1800 : 750;
    const startPerf = performance.now();
    const deadline = startPerf + budgetMs;
    let nextResumeNudge = startPerf + 220;
    while (performance.now() < deadline && ctx.state !== 'closed') {
      await new Promise<void>(resolve => window.setTimeout(resolve, 16));
      if (session !== this.startSessionId || this.ctx !== ctx) return false;
      if (ctx.state === 'running' && ctx.currentTime > initial) return true;
      if (this.retried && ctx.state !== 'running' && performance.now() >= nextResumeNudge) {
        nextResumeNudge = performance.now() + 240;
        void ctx.resume?.().catch?.(() => {});
      }
    }
    return false;
  }

  private openPlaybackGate(): void {
    // The reader's backing or rig can change while start() waits for the audio clock.
    if (this.readerPractice && this.ctx) this.ensureAudioGraph(this.ctx);
    this.chain?.setOutputGate(true, 0.008);
  }

  private ensureAudioGraph(ctx = this.ctx && this.ctx.state !== 'closed' ? this.ctx : getSharedAudioContext()): void {
    if (this.ctx && this.ctx !== ctx) this.disposeAudioGraph();
    if (!this.ctx || !this.chain) {
      this.ctx = ctx;
      if (this.readerPractice && this.activeTrackMuted) return;
      this.chain = new PedalboardAudioChain(ctx);
      this.sampleBank = getGuitarDiSampleBank(ctx);
      void this.sampleBank.preload();
      this.chain.setNamStatusListener((st) => this.onNamStatus?.(st));
      this.lastBoardSig = '';
    }
    this.syncPedalboardAudio();
  }

  private syncPedalboardAudio(): void {
    if (!this.chain) return;
    this.chain.setVolume(this.volume);
    if (this.secondaryMaster && this.ctx) {
      this.secondaryMaster.gain.setTargetAtTime(this.volume * 0.85, this.ctx.currentTime, 0.015);
    }
    const sig = JSON.stringify(this.pedalboard);
    if (sig !== this.lastBoardSig) {
      this.lastBoardSig = sig;
      this.chain.rebuild(this.pedalboard);
    }
  }

  private getPluckBuffer(
    midiNote: number,
    technique?: TabNote['technique'],
    minDurSec = 1.8,
    forceBass = false,
    trackInstrument?: InstrumentFamily,
  ): AudioBuffer | null {
    if (!this.ctx) return null;
    const palmMuted = technique === 'pm';
    const legato = technique === 'h' || technique === 'p';
    const isBass = shouldUseBassPluckSynth(this.pedalboard.voicing, forceBass, trackInstrument);
    const variant = palmMuted ? 'pm' : legato ? 'leg' : minDurSec > 2.2 ? 'long' : 'open';
    const key = `${isBass ? 'bass' : 'guitar'}:${this.pedalboard.pickup}:${midiNote}:${variant}`;
    let buf = this.pluckCache.get(key);
    if (!buf) {
      buf = isBass
        ? synthesizeBassPluckBuffer(this.ctx, midiNote, {
            durationSec: palmMuted ? 0.42 : variant === 'long' ? 4.2 : 2.1,
            palmMuted,
            legato,
            pickup: this.pedalboard.pickup,
          })
        : synthesizeGuitarPluckBuffer(this.ctx, midiNote, this.pedalboard.pickup, {
            durationSec: palmMuted ? 0.35 : variant === 'long' ? 4.2 : 1.9,
            palmMuted,
            legato,
          });
      if (this.pluckCache.size > 160) {
        const oldest = this.pluckCache.keys().next().value;
        if (oldest) this.pluckCache.delete(oldest);
      }
      this.pluckCache.set(key, buf);
    }
    return buf;
  }

  private getEffectiveBpmAtBar(barIndex: number): number {
    if (this.readerPractice) {
      const { sourceBpm, quartersPerBeat = 1 } = this.readerPractice;
      const source = Number.isFinite(sourceBpm) && sourceBpm > 0 ? sourceBpm : this.baseBpm;
      return writtenBpmAtBar(this.bars, source, barIndex) / source * this.baseBpm * this.speedRatio * quartersPerBeat;
    }
    // Tremolo picking follows the same resolved clock as the study's ties.
    const seconds = this.studyBarSeconds?.get(barIndex);
    if (seconds) {
      const bar = this.bars[barIndex]!;
      return 60 * (bar.beats ?? 4) * 4 / (bar.beatType ?? 4) / seconds;
    }
    let rawBpm = this.baseBpm;
    for (let i = Math.min(barIndex, this.bars.length - 1); i >= 0; i--) {
      const barBpm = this.bars[i]?.bpm;
      if (typeof barBpm === 'number' && barBpm >= METRONOME_BPM_RANGE.min && barBpm <= METRONOME_BPM_RANGE.max) {
        rawBpm = barBpm;
        break;
      }
    }
    return rawBpm * this.speedRatio;
  }

  private getEffectiveTripletFeel(barIndex: number): 'none' | '8th' | '16th' {
    for (let i = Math.min(barIndex, this.bars.length - 1); i >= 0; i--) {
      const feel = this.bars[i]?.tripletFeel;
      if (feel) return feel;
    }
    return 'none';
  }

  private getEffectiveDynamicMultiplier(barIndex: number, stepInBar: number): number {
    for (let b = Math.min(barIndex, this.bars.length - 1); b >= 0; b--) {
      const bar = this.bars[b];
      if (!bar) continue;
      const startS = b === barIndex ? stepInBar : bar.columns.length - 1;
      for (let s = startS; s >= 0; s--) {
        const dyn = bar.columns[s]?.dynamic;
        if (dyn) return DYNAMIC_VELOCITY_MAP[dyn] ?? 1.0;
      }
    }
    return 1.0;
  }

  private scheduleUi(time: number, notify: () => void, timers = this.uiTimers): void {
    if (!this.ctx) return;
    timers.schedule(this.ctx, time, () => {
      if (this.isPlaying) notify();
    });
  }

  private scheduleCountInAt(startTime: number, targetBarIndex: number): number {
    const targetBar = this.bars[targetBarIndex];
    const targetStep = this.curStep;
    const barBeats = targetBar?.beats ?? 4;
    const countInBars = this.readerPractice ? Math.max(0, Math.min(8, Math.round(this.readerPractice.countInBars))) : 0;
    const countInTotal = this.readerPractice
      ? countInBars * barBeats
      : (this.metronome.enabled || this.metronome.countInWithoutClick) ? this.metronome.countInBeats : 0;
    if (!this.ctx || countInTotal <= 0) return startTime;

    const beatType = targetBar?.beatType ?? 4;
    const effectiveBpm = this.getEffectiveBpmAtBar(targetBarIndex);
    const beatsPerBar = !this.readerPractice && this.metronome.beatsPerBar > 0 ? this.metronome.beatsPerBar : barBeats;
    const barSec = (60 / effectiveBpm) * (barBeats * (4 / beatType));
    const beatSec = barSec / Math.max(1, beatsPerBar);

    // Repeat the entrance bar's actual clicks, even when the in-playback click is muted.
    const pulses = this.readerPractice?.pulsesForBar(targetBarIndex, this.loopIteration)
      .filter(pulse => pulse.state !== 'off');
    if (pulses?.length) {
      for (let bar = 0; bar < countInBars; bar++) {
        for (const { fraction, state } of pulses) {
          this.triggerClick(startTime + (bar + fraction) * barSec, state === 'accent');
        }
      }
    }

    const entrance = { position: { bar: targetBarIndex, step: this.curStep }, iteration: this.loopIteration,
      countIn: true, order: this.curOrderIdx };
    // Count down written beats. They also keep an entirely silent grid audible.
    for (let i = 0; i < countInTotal; i++) {
      const beatTime = startTime + i * beatSec;
      if (!pulses?.length) this.triggerClick(beatTime, i % beatsPerBar === 0);
      if (this.onCountInBeat) {
        this.scheduleUi(beatTime, () => {
          if (i === 0) this.restartAt = entrance;
          this.onCountInBeat?.(i + 1, countInTotal, targetBarIndex, targetStep, entrance.iteration);
        });
      }
    }

    const entryTime = startTime + countInTotal * beatSec;
    if (this.onCountInBeat) this.scheduleUi(entryTime, () => this.onCountInBeat?.(null, 0));
    return entryTime;
  }

  private beginLoopPass(): void {
    this.loopIteration++;
    this.attackAtStart = true;
    if (this.metronome.countInOnLoop) {
      this.nextStepTime = this.scheduleCountInAt(this.nextStepTime, this.curBar);
    }
  }

  private clearPracticePulses(): void {
    this.practiceTimers.clear();
    this.practiceBus?.disconnect();
    this.practiceBus = null;
  }

  private schedulePracticePulses({ bar, step, iteration, start, duration }: ReaderStep, after = -Infinity): void {
    if (!this.readerPractice || !this.ctx || !this.clickBus) return;
    // Half-open steps keep pulses on a grid boundary from firing twice.
    for (const { fraction, tick, state } of this.readerPractice.pulsesForBar(bar.index, iteration)) {
      const offset = fraction * bar.stepsPerBar - step;
      if (offset < -1e-9 || offset >= 1 - 1e-9) continue;
      const time = start + Math.max(0, offset) * duration;
      if (time <= after) continue;
      if (this.metronome.enabled && state !== 'off') {
        if (!this.practiceBus) {
          this.practiceBus = this.ctx.createGain();
          this.practiceBus.connect(this.clickBus);
        }
        this.triggerClick(time, state === 'accent', this.practiceBus);
      }
      // The panel can open after the entire step has already been scheduled.
      this.scheduleUi(time, () => this.onPracticeTick?.(tick), this.practiceTimers);
    }
  }

  private scheduleLoop(): void {
    if (!this.isPlaying || !this.ctx) return;
    if (this.stalled?.()) {
      // The scheduler points ahead. Resume from the last displayed column instead.
      this.recoverClock();
      return;
    }
    if (this.retried && this.ctx.currentTime >= this.healthyClockAfter) {
      this.retried = false;
    }
    if (this.endAt !== undefined) {
      if (audioOutputTime(this.ctx) >= this.endAt) {
        this.stop();
        this.onEnded?.();
      } else {
        this.timerId = window.setTimeout(() => this.scheduleLoop(), 10);
      }
      return;
    }
    const now = this.ctx.currentTime;
    if (this.practiceSteps.length || this.practiceAttacks.length) {
      this.practiceSteps = this.practiceSteps.filter(step => step.start + step.duration > now);
      this.practiceAttacks = this.practiceAttacks.filter(([, time]) => time > now);
    }
    // Re-anchor the shared step clock whenever UI-thread jitter or a hidden WebView wake-up
    // leaves `nextStepTime` behind `now`, so guitar notes, metronome pulses, and visual TAB cues
    // shift together in exact phase lock instead of clamping notes while dropping overdue clicks.
    if (this.nextStepTime < now - TAB_LOOKAHEAD_SEC) {
      this.nextStepTime = now + WAKE_GAP_LEAD_SEC;
    } else if (this.nextStepTime < now - LATE_STEP_REANCHOR_TOLERANCE_SEC) {
      this.nextStepTime = now + LATE_STEP_LEAD_SEC;
    }
    while (this.nextStepTime < this.ctx.currentTime + TAB_LOOKAHEAD_SEC) {
      const bar = this.bars[this.curBar];
      if (!bar) {
        this.stop();
        this.onEnded?.();
        return;
      }

      const col = bar.columns[this.curStep];
      const baseBarBpm = this.getEffectiveBpmAtBar(this.curBar);
      const stepProgress = this.curStep / Math.max(1, bar.stepsPerBar);
      const rampFactor =
        bar.tempoRamp === 'rit'
          ? 1 - stepProgress * 0.22
          : bar.tempoRamp === 'accel'
            ? 1 + stepProgress * 0.22
            : 1;
      const effectiveBpm = this.readerPractice ? baseBarBpm * rampFactor : Math.max(25, baseBarBpm * rampFactor);
      const beats = bar.beats ?? 4;
      const beatType = bar.beatType ?? 4;
      const fermataScale = bar.fermata ? 1.4 : 1.0;
      const barSec = (60 / effectiveBpm) * (beats * (4 / beatType)) * fermataScale;
      const baseStepSec = barSec / Math.max(1, bar.stepsPerBar);

      // Honor GP8 Swing / Triplet Feel (`8th` or `16th`) by lengthening on-beat & shortening off-beat pairs
      let stepSec = baseStepSec;
      const activeFeel = this.getEffectiveTripletFeel(this.curBar);
      if (activeFeel === '16th' && bar.stepsPerBar >= 8) {
        stepSec = this.curStep % 2 === 0 ? baseStepSec * 1.24 : baseStepSec * 0.76;
      } else if (activeFeel === '8th') {
        const stepsPer8th = Math.max(1, Math.round(bar.stepsPerBar / Math.max(1, beats * (8 / beatType))));
        const eighthIdx = Math.floor(this.curStep / stepsPer8th);
        stepSec = eighthIdx % 2 === 0 ? baseStepSec * 1.24 : baseStepSec * 0.76;
      }

      if (col) {
        this.scheduleColumn(bar, col, this.nextStepTime, stepSec, this.loopIteration);
      }

      if (this.readerPractice) {
        const step = { bar, step: this.curStep, iteration: this.loopIteration, start: this.nextStepTime, duration: stepSec };
        this.practiceSteps.push(step);
        this.schedulePracticePulses(step);
      }

      const activeLoop = this.loopEnabled ? this.loopRange : null;
      this.nextStepTime += stepSec;

      // Exact note/step-granular loop wrap
      if (
        activeLoop &&
        compareTabPos({ bar: this.curBar, step: this.curStep }, { bar: activeLoop.endBar, step: activeLoop.endStep }) >= 0
      ) {
        this.curBar = activeLoop.startBar;
        this.curStep = activeLoop.startStep;
        const foundIdx = this.playbackOrder.indexOf(this.curBar);
        if (foundIdx >= 0) this.curOrderIdx = foundIdx;
        this.beginLoopPass();
        continue;
      }

      this.curStep++;
      if (this.curStep >= bar.stepsPerBar) {
        this.curStep = 0;
        if (!activeLoop && this.playbackOrder.length > 0) {
          this.curOrderIdx += 1;
          if (this.curOrderIdx < this.playbackOrder.length) {
            this.attackAtStart = this.playbackOrder[this.curOrderIdx] !== this.curBar + 1;
            this.curBar = this.playbackOrder[this.curOrderIdx]!;
            continue;
          }
          if (this.loopEnabled) {
            this.curOrderIdx = 0;
            this.curBar = this.playbackOrder[0] ?? 0;
            this.beginLoopPass();
            continue;
          }
          this.endAt = this.nextStepTime;
          break;
        }
        this.curBar++;
        if (this.curBar >= this.bars.length) {
          if (this.loopEnabled) {
            this.curBar = 0;
            this.curOrderIdx = 0;
            this.curStep = 0;
            this.beginLoopPass();
            continue;
          }
          this.endAt = this.nextStepTime;
          break;
        }
        this.curOrderIdx = resolvePlaybackOrderIndex(
          this.playbackOrder,
          this.curOrderIdx,
          this.curBar,
        );
      }
    }

    this.timerId = window.setTimeout(() => this.scheduleLoop(), TAB_SCHEDULER_INTERVAL_MS);
  }

  private computeNoteSustainSec(
    bar: TabBar, step: number, note: TabNote, stepSec: number, backing?: BackingTabTrack,
  ): number {
    const loop = this.loopEnabled ? this.loopRange : null;
    const bars = backing?.bars ?? this.bars;
    const end = loop && bars[loop.endBar] && this.bars[loop.endBar] ? {
      bar: loop.endBar,
      step: (loop.endStep + 1) * bars[loop.endBar]!.stepsPerBar / this.bars[loop.endBar]!.stepsPerBar - 1,
    } : undefined;
    const seconds = tiedDurationSec(bars, { bar: bar.index, step }, note, next => {
      if (next.index === bar.index) return stepSec;
      if (this.studyBarSeconds) {
        const seconds = this.studyBarSeconds.get(next.index);
        return seconds === undefined ? undefined : seconds / next.stepsPerBar;
      }
      if (!loop && !this.studyGateOpen && this.playbackOrder[this.curOrderIdx + next.index - bar.index] !== next.index) {
        return undefined;
      }
      const clock = this.bars[next.index];
      if (!clock) return undefined;
      const beats = (clock.beats ?? 4) * 4 / (clock.beatType ?? 4);
      return 60 * beats * (clock.fermata ? 1.4 : 1) / this.getEffectiveBpmAtBar(clock.index) / next.stepsPerBar;
    }, end);
    const ring = note.letRing || (backing ? backing.autoLetRing : this.autoLetRing);
    return Math.max(0.06, seconds * (ring ? 2.4 : 1) * (note.staccato ? 0.42 : 1));
  }

  /** Prepares the audio graph and opens the pedalboard output gate for external study playback. */
  public startStudyPlayback(targetCtx?: AudioContext): void {
    this.prepareAudio(targetCtx);
    this.chain?.setOutputGate(true, 0.008);
    this.studyGateOpen = true;
  }

  /** Update the score and tie durations without rebuilding the audio chain. */
  public syncStudyPass(bars: TabBar[], barSeconds: ReadonlyMap<number, number>): void {
    this.bars = bars;
    this.studyBarSeconds = barSeconds;
  }

  /** Share the TAB voice and articulation engine with an external musical clock. */
  public playStudyColumn(bar: TabBar, column: TabColumn, time: number, stepSec: number) {
    if (!this.studyGateOpen) {
      this.ensureAudioGraph();
      this.chain?.setOutputGate(true, 0.008);
      this.studyGateOpen = true;
    }
    this.attackAtStart = column.stepInBar === 0 && bar.index === (this.studyBarSeconds?.keys().next().value ?? 0);
    this.scheduleColumn(bar, column, time, stepSec, 0);
  }

  // Retain individual onsets so unmuting partway through a strum or tremolo
  // can restore its remaining notes without replaying the column.
  private scheduleActiveAttack(...attack: Parameters<TabPlaybackEngine['pluckMidi']>): void {
    if (this.readerPractice) this.practiceAttacks.push(attack);
    if (!this.activeTrackMuted) this.pluckMidi(...attack);
  }

  private scheduleColumn(
    bar: TabBar,
    col: TabColumn,
    time: number,
    stepSec: number,
    iteration: number,
  ): void {
    if (!this.ctx) return;

    if (!this.readerPractice && this.metronome.enabled) {
      const clicksPerBar = this.metronome.beatsPerBar > 0 ? this.metronome.beatsPerBar : (bar.beats ?? 4);
      const clicks = getMetronomeClicksForStep(col.stepInBar, bar.stepsPerBar, clicksPerBar);
      for (const click of clicks) {
        this.triggerClick(time + click.fracInStep * stepSec, click.isAccent);
      }
    }

    // A passage may start on a continuation whose original attack was outside playback.
    const attackAtStart = this.attackAtStart;
    this.attackAtStart = false;
    const rawAttackNotes = attackAtStart ? col.notes : col.notes.filter(n => !n.tied);
    if ((!this.activeTrackMuted || this.readerPractice) && rawAttackNotes.length > 0) {
      const strokeAccent =
        col.pickStroke === 'down'
          ? 1.03
          : col.pickStroke === 'up'
            ? 0.92
            : this.pickStrokeCount++ % 2 === 0
              ? 1.0
              : 0.91;
      const dynamicMarkScale = this.getEffectiveDynamicMultiplier(bar.index, col.stepInBar);

      // Order strum/arpeggio direction cleanly (down = low E -> high e, up = high e -> low E)
      const isUpBrush = col.brush === 'brush-up' || col.brush === 'arpeggio-up';
      const isDownBrush = col.brush === 'brush-down' || col.brush === 'arpeggio-down' || col.brush === 'rasgueado';
      const orderedNotes = isDownBrush
        ? [...rawAttackNotes].sort((a, b) => b.stringIndex - a.stringIndex)
        : isUpBrush
          ? [...rawAttackNotes].sort((a, b) => a.stringIndex - b.stringIndex)
          : rawAttackNotes;

      const strumGapSec =
        col.brush === 'arpeggio-down' || col.brush === 'arpeggio-up'
          ? 0.036
          : col.brush === 'brush-down' || col.brush === 'brush-up'
            ? 0.018
            : col.brush === 'rasgueado'
              ? 0.014
              : 0.004;

      orderedNotes.forEach((note, idx) => {
        const effectiveTech = note.technique ?? (col.isPalmMuted ? 'pm' : undefined);
        const sustainSec = this.computeNoteSustainSec(bar, col.stepInBar, note, stepSec);
        const noteAccentScale = note.ghost
          ? 0.45
          : note.heavyAccent
            ? 1.38
            : note.accent
              ? 1.24
              : 1.0;
        const soundingMidi = note.midiNote + this.capo;
        const noteTime = Math.max(this.ctx!.currentTime, time + idx * strumGapSec - (note.grace ? 0.032 : 0));
        const extras = {
          bendSemitones: note.bendSemitones,
          bendStyle: note.bendStyle,
          dead: note.dead,
          harmonic: note.harmonic,
          tapped: note.tapped,
          slideKind: note.slideKind,
          vibratoKind: note.vibratoKind,
          whammy: note.whammy,
          fade: note.fade,
          trillSemitones: note.trillFret !== undefined ? note.trillFret - note.fret : undefined,
        };

        if (note.tremoloPick && !note.dead) {
          const effectiveBpm = this.getEffectiveBpmAtBar(bar.index);
          const beatSec = 60 / Math.max(5, effectiveBpm);
          const pickPeriod =
            note.tremoloPick === '1/32'
              ? beatSec / 8
              : note.tremoloPick === '1/16'
                ? beatSec / 4
                : beatSec / 2;
          const reps = Math.max(1, Math.min(16, Math.floor(sustainSec / Math.max(0.035, pickPeriod))));
          for (let r = 0; r < reps; r += 1) {
            this.scheduleActiveAttack(
              soundingMidi,
              noteTime + r * pickPeriod,
              Math.max(0.05, pickPeriod * 1.1),
              effectiveTech,
              note.stringIndex,
              strokeAccent * noteAccentScale * dynamicMarkScale * (r % 2 === 0 ? 1.0 : 0.9),
              extras,
              false,
              this.activeTrackInstrument,
            );
          }
        } else {
          this.scheduleActiveAttack(
            soundingMidi,
            noteTime,
            note.grace ? Math.min(0.08, sustainSec) : sustainSec,
            effectiveTech,
            note.stringIndex,
            strokeAccent * noteAccentScale * dynamicMarkScale,
            extras,
            false,
            this.activeTrackInstrument,
          );
        }
      });
    }

    // Schedule synchronized multi-track backing tracks on the zero-NAM secondary Web Audio bus
    if (this.backingTracks.length > 0) {
      this.ensureSecondaryBus();
      for (let tIdx = 0; tIdx < this.backingTracks.length; tIdx += 1) {
        const bt = this.backingTracks[tIdx]!;
        const btBar = bt.bars[bar.index];
        if (!btBar || bt.volume <= 0.01) continue;
        const scheduledCols = getBackingColumnsForStep(col.stepInBar, bar.stepsPerBar, btBar);
        if (scheduledCols.length === 0) continue;
        const btCapo = Math.max(0, Math.min(12, Math.round(bt.capo ?? 0)));
        const btInstrument: InstrumentFamily = bt.instrument ?? 'guitar';
        const btStepSec =
          (stepSec * Math.max(1, bar.stepsPerBar)) / Math.max(1, btBar.stepsPerBar);
        for (const { column: btCol, fracInStep } of scheduledCols) {
          if (btCol.notes.length === 0) continue;
          const isStepStart = attackAtStart && fracInStep < 1e-6;
          const btAttacks = isStepStart ? btCol.notes : btCol.notes.filter((n) => !n.tied);
          const eventTime = time + fracInStep * stepSec;
          btAttacks.forEach((note, idx) => {
            const effectiveTech = note.technique ?? (btCol.isPalmMuted ? 'pm' : undefined);
            const durSec = this.computeNoteSustainSec(btBar, btCol.stepInBar, note, btStepSec, bt);
            this.pluckMidi(
              note.midiNote + btCapo,
              eventTime + idx * 0.004,
              durSec,
              effectiveTech,
              100 + tIdx * 10 + note.stringIndex,
              0.78 * bt.volume,
              {
                bendSemitones: note.bendSemitones,
                bendStyle: note.bendStyle,
                dead: note.dead,
                harmonic: note.harmonic,
                tapped: note.tapped,
                slideKind: note.slideKind,
                vibratoKind: note.vibratoKind,
                whammy: note.whammy,
                fade: note.fade,
              },
              btInstrument === 'bass',
              btInstrument,
              true,
            );
          });
        }
      }
    }

    const attackNotes = attackAtStart ? rawAttackNotes.filter(n => !n.tied) : rawAttackNotes;

    // Notify low-latency tab matcher only for newly attacked notes (never penalize holding a tie!)
    if (this.onColumnScheduled && attackNotes.length > 0) {
      const expectedOutputAtMs = performance.now() + (time - audioOutputTime(this.ctx)) * 1000;
      const soundingNotes = this.capo === 0 ? attackNotes :
        attackNotes.map((note) => ({ ...note, midiNote: note.midiNote + this.capo }));
      this.onColumnScheduled(
        this.capo === 0 && attackNotes.length === col.notes.length ? col : { ...col, notes: soundingNotes },
        expectedOutputAtMs,
        iteration,
      );
    }

    if (this.onCursor) {
      const order = this.curOrderIdx;
      this.scheduleUi(time, () => {
        this.restartAt = { position: { bar: bar.index, step: col.stepInBar }, iteration, countIn: false, order };
        this.onCursor?.(bar.index, col.stepInBar, col, iteration);
      });
    }
  }

  private pluckMidi(
    midiNote: number,
    time: number,
    durSec: number,
    technique?: TabNote['technique'],
    stringIndex?: number,
    velocity = 1.0,
    extras?: {
      bendSemitones?: number;
      bendStyle?: TabNote['bendStyle'];
      dead?: boolean;
      harmonic?: TabNote['harmonic'];
      tapped?: boolean;
      slideKind?: TabNote['slideKind'];
      vibratoKind?: TabNote['vibratoKind'];
      whammy?: TabNote['whammy'];
      fade?: TabNote['fade'];
      trillSemitones?: number;
    },
    forceBass = false,
    trackInstrument?: InstrumentFamily,
    useSecondaryBus = false,
  ): void {
    if (!this.ctx || !this.chain) return;

    // Per-string monophonic choking: a new note on the same string cleanly silences prior takes
    if (stringIndex !== undefined) {
      const prevVoices = this.activeStringVoices.get(stringIndex);
      if (prevVoices) {
        for (const prev of prevVoices) {
          try {
            fadeOutGainSmoothly(prev.env.gain, time, 0.009);
            prev.src.stop(time + 0.015);
          } catch {
            // Ignore already-stopped voice
          }
        }
      }
    }

    const strokeIdx = this.pickStrokeCount++;
    const resolvedInstrument = resolveTrackSynthInstrument(
      this.pedalboard.voicing,
      trackInstrument,
      forceBass,
    );
    const isDoubleTracked =
      !useSecondaryBus &&
      resolvedInstrument !== 'bass' &&
      Boolean(this.pedalboard.nam.doubleTrack && this.pedalboard.nam.enabled);
    const createdVoices: ActiveVoiceHandle[] = [];

    if (isDoubleTracked) {
      // Genuine studio double-tracking: two independent recorded round-robin DI takes panned L/R
      const left = this.scheduleVoiceTake(
        midiNote,
        time,
        durSec,
        technique,
        velocity,
        {
          strokeIndex: strokeIdx,
          preferNeighborShift: false,
          pan: -0.82,
          detuneCents: -2.5,
        },
        extras,
        forceBass,
        trackInstrument,
        false,
      );
      const rightOffsetSec = 0.011 + ((strokeIdx % 4) * 0.0012);
      const right = this.scheduleVoiceTake(
        midiNote,
        time + rightOffsetSec,
        durSec,
        technique,
        velocity * 0.94,
        {
          strokeIndex: strokeIdx + 1,
          preferNeighborShift: true,
          pan: 0.82,
          detuneCents: 2.5,
        },
        extras,
        forceBass,
        trackInstrument,
        false,
      );
      if (left) createdVoices.push(left);
      if (right) createdVoices.push(right);
    } else {
      const single = this.scheduleVoiceTake(
        midiNote,
        time,
        durSec,
        technique,
        velocity,
        {
          strokeIndex: strokeIdx,
          preferNeighborShift: strokeIdx % 4 >= 2,
          pan: 0,
          detuneCents: 0,
        },
        extras,
        forceBass,
        trackInstrument,
        useSecondaryBus,
      );
      if (single) createdVoices.push(single);
    }

    if (stringIndex !== undefined && createdVoices.length > 0) {
      this.activeStringVoices.set(stringIndex, createdVoices);
      const lead = createdVoices[0]!;
      lead.src.onended = () => {
        if (this.activeStringVoices.get(stringIndex) === createdVoices) {
          this.activeStringVoices.delete(stringIndex);
        }
      };
    }
  }

  private scheduleVoiceTake(
    midiNote: number,
    time: number,
    durSec: number,
    technique: TabNote['technique'],
    velocity: number,
    take: { strokeIndex: number; preferNeighborShift: boolean; pan: number; detuneCents: number },
    extras?: {
      bendSemitones?: number;
      bendStyle?: TabNote['bendStyle'];
      dead?: boolean;
      harmonic?: TabNote['harmonic'];
      tapped?: boolean;
      slideKind?: TabNote['slideKind'];
      vibratoKind?: TabNote['vibratoKind'];
      whammy?: TabNote['whammy'];
      fade?: TabNote['fade'];
      trillSemitones?: number;
    },
    forceBass = false,
    trackInstrument?: InstrumentFamily,
    useSecondaryBus = false,
  ): ActiveVoiceHandle | null {
    if (!this.ctx || !this.chain) return null;

    const harmonicShift =
      extras?.harmonic === 'pinch' || extras?.harmonic === 'artificial' || extras?.harmonic === 'tapped'
        ? 12
        : extras?.harmonic === 'semi'
          ? 7
          : 0;
    const effectiveMidi = midiNote + harmonicShift;
    const useBassSynth = shouldUseBassPluckSynth(
      this.pedalboard.voicing,
      forceBass,
      trackInstrument,
    );
    const realSample = useBassSynth
      ? null
      : this.sampleBank?.getNoteSample(
          effectiveMidi,
          take.strokeIndex,
          take.preferNeighborShift,
        );
    const buffer =
      realSample?.buffer ??
      this.getPluckBuffer(
        effectiveMidi,
        extras?.dead ? 'pm' : technique,
        durSec,
        forceBass,
        trackInstrument,
      );
    if (!buffer) return null;

    const isRealSample = realSample !== null && realSample !== undefined;
    const baseRate = realSample?.playbackRate ?? 1.0;
    const detunedRate = baseRate * Math.pow(2, take.detuneCents / 1200);

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(detunedRate, time);

    if (technique === 'b' && !extras?.dead) {
      const semitones = extras?.bendSemitones && extras.bendSemitones > 0 ? extras.bendSemitones : 2;
      const bentRate = detunedRate * Math.pow(2, semitones / 12);
      const style = extras?.bendStyle ?? 'bend';
      if (style === 'pre-bend') {
        src.playbackRate.setValueAtTime(bentRate, time);
      } else if (style === 'pre-bend-release') {
        src.playbackRate.setValueAtTime(bentRate, time);
        src.playbackRate.linearRampToValueAtTime(detunedRate, time + Math.min(0.28, durSec * 0.72));
      } else if (style === 'hold') {
        src.playbackRate.setValueAtTime(bentRate, time);
      } else if (style === 'bend-release') {
        const upEnd = time + Math.min(0.14, durSec * 0.38);
        const downEnd = time + Math.min(0.32, durSec * 0.82);
        src.playbackRate.linearRampToValueAtTime(bentRate, upEnd);
        src.playbackRate.linearRampToValueAtTime(detunedRate, downEnd);
      } else {
        src.playbackRate.linearRampToValueAtTime(bentRate, time + Math.min(0.16, durSec * 0.55));
      }
    } else if (technique === 's' && !extras?.dead) {
      const sk = extras?.slideKind ?? 'shift';
      if (sk === 'in-above') {
        src.playbackRate.setValueAtTime(detunedRate * Math.pow(2, 3 / 12), time);
        src.playbackRate.linearRampToValueAtTime(detunedRate, time + Math.min(0.09, durSec * 0.35));
      } else if (sk === 'out-down') {
        src.playbackRate.setValueAtTime(detunedRate, time);
        src.playbackRate.linearRampToValueAtTime(detunedRate * Math.pow(2, -4 / 12), time + Math.min(0.22, durSec * 0.85));
      } else if (sk === 'out-up') {
        src.playbackRate.setValueAtTime(detunedRate, time);
        src.playbackRate.linearRampToValueAtTime(detunedRate * Math.pow(2, 4 / 12), time + Math.min(0.22, durSec * 0.85));
      } else {
        src.playbackRate.setValueAtTime(detunedRate * Math.pow(2, -2 / 12), time);
        src.playbackRate.linearRampToValueAtTime(detunedRate, time + Math.min(0.09, durSec * 0.35));
      }
    }

    // Whammy bar pitch contours
    if (extras?.whammy && !extras?.dead) {
      if (extras.whammy === 'dive') {
        src.playbackRate.linearRampToValueAtTime(detunedRate * Math.pow(2, -7 / 12), time + Math.min(0.35, durSec * 0.85));
      } else if (extras.whammy === 'dip') {
        const mid = time + Math.min(0.12, durSec * 0.4);
        const end = time + Math.min(0.26, durSec * 0.85);
        src.playbackRate.linearRampToValueAtTime(detunedRate * Math.pow(2, -3 / 12), mid);
        src.playbackRate.linearRampToValueAtTime(detunedRate, end);
      } else if (extras.whammy === 'pre-dive') {
        src.playbackRate.setValueAtTime(detunedRate * Math.pow(2, -4 / 12), time);
        src.playbackRate.linearRampToValueAtTime(detunedRate, time + Math.min(0.22, durSec * 0.65));
      }
    }

    // Trill rapid alternating pitch oscillation
    if (extras?.trillSemitones && extras.trillSemitones !== 0 && !extras?.dead) {
      const trillRate = detunedRate * Math.pow(2, extras.trillSemitones / 12);
      const stepDur = 0.055;
      const flips = Math.max(2, Math.min(16, Math.floor(durSec / stepDur)));
      for (let f = 1; f < flips; f += 1) {
        src.playbackRate.setValueAtTime(f % 2 === 1 ? trillRate : detunedRate, time + f * stepDur);
      }
    }

    const isDead = Boolean(extras?.dead);
    const isPm = technique === 'pm' || isDead;
    const isLegato = technique === 'h' || technique === 'p' || Boolean(extras?.tapped);

    // Real FreePats DI peaks at 0 dBFS; scale cleanly to authentic guitar DI level (-11.7 dBFS)
    const diCalib = isRealSample ? (isPm ? 0.31 : 0.26) : 1.0;
    const gainLevel = Math.max(
      0.06,
      Math.min(1.05, velocity * diCalib * (isDead ? 0.45 : isLegato ? 0.84 : 1.0)),
    );

    const rawHold = isDead ? 0.042 : isPm ? Math.min(0.135, durSec * 0.72) : durSec;
    const holdDur = isDead ? 0.042 : isPm ? Math.max(0.075, rawHold) : Math.min(3.8, Math.max(0.08, rawHold));
    const releaseDur = isDead ? 0.015 : isPm ? 0.024 : 0.055;
    const releaseStart = Math.max(time + 0.025, time + holdDur - releaseDur);

    const env = this.ctx.createGain();
    scheduleNoteGainEnvelope({
      gainParam: env.gain,
      currentTime: this.ctx.currentTime,
      startTime: time,
      holdDur,
      releaseStart,
      gainLevel,
      isLegato,
      fade: extras?.fade,
    });

    const extraNodes: AudioNode[] = [];
    let tail: AudioNode = src;

    if ((technique === 'v' || extras?.whammy === 'flutter') && typeof this.ctx.createOscillator === 'function') {
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.type = 'sine';
      const isFlutter = extras?.whammy === 'flutter';
      const isWide = extras?.vibratoKind === 'wide';
      lfo.frequency.setValueAtTime(isFlutter ? 15 : isWide ? 6.2 : 5.5, time);
      lfoGain.gain.setValueAtTime(0, time);
      lfoGain.gain.linearRampToValueAtTime(
        isFlutter ? 65 : isWide ? 56 : 26,
        time + Math.min(0.08, holdDur * 0.35),
      );
      lfo.connect(lfoGain);
      lfoGain.connect(src.detune);
      lfo.start(time);
      lfo.stop(time + holdDur + 0.04);
      extraNodes.push(lfo, lfoGain);
    }

    if (isPm && isRealSample) {
      // Dynamic palm-mute physics: brief open pick bite (3.4 kHz) rapidly damped by bridge hand to 430 Hz
      // with resonant 145 Hz palm-saddle body thump
      const pmThump = this.ctx.createBiquadFilter();
      pmThump.type = 'peaking';
      pmThump.frequency.value = midiNote <= 46 ? 145 : 195;
      pmThump.Q.value = 1.2;
      pmThump.gain.value = 3.2;

      const pmDamp = this.ctx.createBiquadFilter();
      pmDamp.type = 'lowpass';
      pmDamp.Q.value = 1.4;
      pmDamp.frequency.setValueAtTime(3400, time);
      pmDamp.frequency.exponentialRampToValueAtTime(430, time + 0.055);

      tail.connect(pmThump);
      pmThump.connect(pmDamp);
      tail = pmDamp;
      extraNodes.push(pmThump, pmDamp);
    }

    tail.connect(env);
    let outputNode: AudioNode = env;

    if (take.pan !== 0 && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = take.pan;
      env.connect(panner);
      outputNode = panner;
      extraNodes.push(panner);
    }

    const destinationBus: AudioNode = useSecondaryBus
      ? (useBassSynth ? this.secondaryBassIn : this.secondaryGuitarIn) ?? this.chain.input
      : this.chain.input;
    outputNode.connect(destinationBus);

    // Legato skips the initial 28ms pick transient so hammer-ons/pull-offs bloom smoothly
    const startOffset = isRealSample && isLegato ? 0.028 : 0;
    src.start(time, startOffset);
    src.stop(time + holdDur + 0.03);

    // Layer subtle real CC0 DI muted-string percussion transient on palm mutes
    if (isPm && isRealSample && !useSecondaryBus) {
      this.triggerAuxDiNoise(
        this.sampleBank?.getMuteChugBuffer(take.strokeIndex) ?? null,
        time,
        0.13 * velocity,
        take.pan,
      );
    }

    // Whisper-subtle real string-release damping noise after long sustained notes
    if (!isPm && isRealSample && !useSecondaryBus && holdDur >= 0.42 && take.pan <= 0) {
      this.triggerAuxDiNoise(
        this.sampleBank?.getReleaseNoiseBuffer(take.strokeIndex) ?? null,
        releaseStart,
        0.042 * velocity,
        take.pan,
      );
    }

    const handle: ActiveVoiceHandle = { env, src, startTime: time, extraNodes };
    this.liveVoices.add(handle);
    src.addEventListener('ended', () => {
      this.liveVoices.delete(handle);
      try {
        src.disconnect();
        env.disconnect();
        for (const node of extraNodes) node.disconnect();
      } catch {
        // Already disconnected
      }
    });

    return handle;
  }

  private triggerAuxDiNoise(
    buffer: AudioBuffer | null,
    time: number,
    gainAmt: number,
    pan: number,
  ): void {
    if (!buffer || !this.ctx || !this.chain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(gainAmt, time + 0.002);
    src.connect(g);
    const extraNodes: AudioNode[] = [];
    if (pan !== 0 && typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.chain.input);
      extraNodes.push(p);
    } else {
      g.connect(this.chain.input);
    }
    const handle: ActiveVoiceHandle = { env: g, src, startTime: time, extraNodes };
    this.liveVoices.add(handle);
    src.addEventListener('ended', () => {
      this.liveVoices.delete(handle);
      try {
        src.disconnect();
        g.disconnect();
        for (const node of extraNodes) node.disconnect();
      } catch {
        // Already disconnected
      }
    });
    src.start(time);
  }

  private triggerClick(time: number, isAccent: boolean, bus = this.clickBus): void {
    if (!this.ctx) return;
    triggerMetronomeClick(
      this.ctx,
      bus ?? this.ctx.destination,
      time,
      0.55,
      metronomeTone(this.metronomeSound, this.metronomeAccentSound, isAccent),
      isAccent,
      true,
    );
  }
}
