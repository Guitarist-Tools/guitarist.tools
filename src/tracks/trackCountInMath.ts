import { beatClick, MIN_CLICK_SPACING_SEC, type EffectiveBeat } from './beatMapMath';

export interface CountInClick {
  readonly index: number;
  readonly beatInBar: number;
  readonly isAccent: boolean;
  readonly offsetSeconds: number;
}

export interface CountInPlan {
  readonly bpm: number;
  readonly beatsPerBar: number;
  readonly totalBeats: number;
  readonly beatDurationSec: number;
  readonly totalDurationSec: number;
  /**
   * Seconds to start song audio before the count-in ends. For a long fixed-tempo
   * intro the first click can arrive whole beats later, still on the same pulse.
   */
  readonly leadInOffsetSec: number;
  readonly clicks: readonly CountInClick[];
}

export interface CountInLiveState {
  readonly currentBeat: number;
  readonly beatsPerBar: number;
  readonly totalBeats: number;
  readonly beatsRemaining: number;
  readonly bpm: number;
}

export interface ScheduledLoopPass {
  readonly passNumber: number;
  readonly countInStartAt: number;
  readonly songStartAt: number;
  readonly songEndAt: number;
  readonly audioStartOffset: number;
  /** False when pass 1 was resumed/resynced mid-playback without a count-in (e.g. seek or speed change). */
  readonly hasCountIn?: boolean;
  /** Optional per-pass count-in plan when pass 1 starts at a different offset than subsequent loop passes. */
  readonly countInPlan?: CountInPlan;
}

export interface LoopPassPlaybackDisplay {
  readonly passNumber: number;
  readonly songTime: number;
  readonly countInState: CountInLiveState | null;
}

export interface LoopRateReanchorResult {
  readonly wasInCountIn: boolean;
  readonly passNumber: number;
  readonly currentSongPos: number;
  readonly passes: ScheduledLoopPass[];
}

function doesPassHaveCountIn(pass: ScheduledLoopPass): boolean {
  return pass.hasCountIn ?? pass.songStartAt > pass.countInStartAt + 0.005;
}

/**
 * Returns true if `audioNow` falls inside the count-in window of `pass` (before Beat 1 lands).
 */
export function isPassInCountIn(
  audioNow: number,
  pass: ScheduledLoopPass,
  defaultPlan: CountInPlan,
): boolean {
  if (!doesPassHaveCountIn(pass)) return false;
  const plan = pass.countInPlan ?? defaultPlan;
  return audioNow < pass.countInStartAt + plan.totalDurationSec;
}

/**
 * Re-anchors the active scheduled loop pass in-place when playback speed changes mid-loop.
 * Computes the exact song position at `audioNow` using `oldRate`, drops any pre-scheduled
 * future passes (preventing an already-queued Pass 2 count-in from firing early at the old
 * speed's `songEndAt`), and extends/shortens `songEndAt` for the new `newRate`.
 */
export function reanchorLoopPassesForRateChange(
  passes: readonly ScheduledLoopPass[],
  audioNow: number,
  oldRate: number,
  newRate: number,
  loopEndTime: number,
  defaultPlan: CountInPlan,
  latencyDeltaSec = 0,
): LoopRateReanchorResult | null {
  if (passes.length === 0) return null;
  const safeOldRate = Math.max(0.25, Math.min(2, oldRate || 1));
  const safeNewRate = Math.max(0.25, Math.min(2, newRate || 1));

  const activePass = passes.find((p) => audioNow < p.songEndAt) ?? passes[passes.length - 1]!;
  if (isPassInCountIn(audioNow, activePass, defaultPlan)) {
    return {
      wasInCountIn: true,
      passNumber: activePass.passNumber,
      currentSongPos: activePass.audioStartOffset,
      passes: [activePass],
    };
  }

  const elapsedReal = Math.max(0, audioNow - activePass.songStartAt);
  const maxRealDur = Math.max(0, activePass.songEndAt - activePass.songStartAt);
  const rawPos = activePass.audioStartOffset + Math.min(maxRealDur, elapsedReal) * safeOldRate;
  const currentSongPos = Math.min(loopEndTime, Math.max(0, rawPos));

  const remainingSong = Math.max(0.05, loopEndTime - currentSongPos);
  const anchoredStartAt = audioNow + latencyDeltaSec;
  const reanchoredPass: ScheduledLoopPass = {
    passNumber: activePass.passNumber,
    countInStartAt: anchoredStartAt,
    songStartAt: anchoredStartAt,
    songEndAt: anchoredStartAt + remainingSong / safeNewRate,
    audioStartOffset: currentSongPos,
    hasCountIn: false,
  };

  return {
    wasInCountIn: false,
    passNumber: activePass.passNumber,
    currentSongPos,
    passes: [reanchoredPass],
  };
}

/**
 * Resolves the live UI state (active pass number, playhead position, and optional count-in beat)
 * for a sequence of scheduled loop passes that each begin with a tempo-locked count-in.
 */
export function resolveLoopPassDisplay(
  audioNow: number,
  passes: readonly ScheduledLoopPass[],
  plan: CountInPlan,
  playbackRate = 1,
): LoopPassPlaybackDisplay | null {
  if (passes.length === 0) return null;
  const safeRate = Math.max(0.25, Math.min(2, playbackRate || 1));

  for (const pass of passes) {
    const passHasCountIn = doesPassHaveCountIn(pass);
    const passPlan = pass.countInPlan ?? plan;
    if (audioNow < pass.songStartAt) {
      return {
        passNumber: pass.passNumber,
        songTime: pass.audioStartOffset,
        countInState: passHasCountIn
          ? getCountInLiveState(audioNow, pass.countInStartAt, passPlan)
          : null,
      };
    }
    if (audioNow < pass.songEndAt) {
      const elapsedReal = Math.max(0, audioNow - pass.songStartAt);
      const maxRealDur = Math.max(0, pass.songEndAt - pass.songStartAt);
      const liveCountIn = passHasCountIn
        ? getCountInLiveState(audioNow, pass.countInStartAt, passPlan)
        : null;
      return {
        passNumber: pass.passNumber,
        songTime: pass.audioStartOffset + Math.min(maxRealDur, elapsedReal) * safeRate,
        countInState: liveCountIn,
      };
    }
  }

  const last = passes[passes.length - 1]!;
  return {
    passNumber: last.passNumber,
    songTime: last.audioStartOffset + Math.max(0, last.songEndAt - last.songStartAt) * safeRate,
    countInState: null,
  };
}

const DEFAULT_COUNT_IN_BPM = 120;
const DEFAULT_BEATS_PER_BAR = 4;

/**
 * Resolves the exact tempo and meter at `startSongTime` and builds a sample-accurate
 * pre-roll click schedule so count-in beats transition seamlessly into beat 1 of playback.
 */
export function buildCountInPlan(
  effectiveBeats: readonly EffectiveBeat[],
  startSongTime: number,
  fallbackBpm?: number | null,
  fallbackBeatsPerBar?: number | null,
  countInBars = 1,
  playbackRate = 1,
): CountInPlan | null {
  if (countInBars <= 0) return null;
  const safeRate = Math.max(0.25, Math.min(2, playbackRate || 1));

  let resolvedBpm = fallbackBpm && fallbackBpm > 0 ? fallbackBpm : DEFAULT_COUNT_IN_BPM;
  let resolvedBeatsPerBar =
    fallbackBeatsPerBar && fallbackBeatsPerBar >= 1 ? fallbackBeatsPerBar : DEFAULT_BEATS_PER_BAR;
  let anchor: EffectiveBeat | undefined;

  if (effectiveBeats.length > 0) {
    // Pick the beat closest to (or immediately following) the playback start position
    let match = effectiveBeats[0]!;
    let bestDist = Math.abs(match.time - startSongTime);
    for (const beat of effectiveBeats) {
      const dist = Math.abs(beat.time - startSongTime);
      if (dist < bestDist) {
        bestDist = dist;
        match = beat;
      }
      if (beat.time > startSongTime + 2) break;
    }
    if (match.localBpm > 0) resolvedBpm = match.localBpm;
    if (match.beatsPerBar >= 1) resolvedBeatsPerBar = match.beatsPerBar;
    anchor = match;
  }

  // A written pulse can be an eighth or a sixteenth. Apply practice speed after
  // resolving the pulse tempo so the count-in and the first bar stay in phase.
  const bpm = anchor?.fixed || anchor?.accent != null
    ? Math.max(1, resolvedBpm * safeRate)
    : Math.max(25, Math.min(320, resolvedBpm * safeRate));
  const beatsPerBar = Math.max(1, Math.min(32, Math.round(resolvedBeatsPerBar)));
  const beatDurationSec = 60 / bpm;
  const totalBeats = beatsPerBar * countInBars;
  const totalDurationSec = totalBeats * beatDurationSec;

  // Align count-in phase to the first beat at/after startSongTime (scaled by playbackRate) so the
  // song's beat grid enters in lockstep with the final count-in beat at any practice speed.
  let leadInOffsetSec = 0;
  if (effectiveBeats.length > 0) {
    const firstUpcoming = effectiveBeats.find((b) => b.time >= startSongTime - 0.005);
    if (firstUpcoming) {
      const deltaReal = Math.max(0, (firstUpcoming.time - startSongTime) / safeRate);
      if (firstUpcoming.fixed) {
        // Preserve the intro. Only its fractional beat shifts the count-in.
        const phase = deltaReal % beatDurationSec;
        leadInOffsetSec = beatDurationSec - phase < 1e-8 ? 0 : phase;
      } else if (deltaReal > 0.005 && deltaReal <= beatDurationSec * 1.15 && deltaReal < totalDurationSec - 0.05) {
        leadInOffsetSec = deltaReal;
      }
    }
  }

  // Group-only clicks leave silent written beats in place, preserving the full bar duration.
  const pattern = new Map<number, EffectiveBeat>();
  if (anchor?.accent != null || anchor?.groupOnly) {
    for (const beat of effectiveBeats) {
      if (beat.barIndex === anchor.barIndex) pattern.set(beat.beatInBar, beat);
    }
  }
  const clicks: CountInClick[] = [];
  for (let i = 0; i < totalBeats; i++) {
    const beatInBar = (i % beatsPerBar) + 1;
    const beat = pattern.get(beatInBar);
    const click = beat ? beatClick(beat) : beatInBar === 1 ? 'accent' : 'normal';
    if (click === 'off' || (!beat && anchor?.groupOnly)) continue;
    const offsetSeconds = i * beatDurationSec;
    const previous = clicks.at(-1);
    if (previous && offsetSeconds - previous.offsetSeconds < MIN_CLICK_SPACING_SEC) continue;
    clicks.push({
      index: i,
      beatInBar,
      isAccent: click === 'accent',
      offsetSeconds,
    });
  }

  return {
    bpm,
    beatsPerBar,
    totalBeats,
    beatDurationSec,
    totalDurationSec,
    leadInOffsetSec,
    clicks,
  };
}

/** Computes the active visual beat number during a scheduled count-in, or null once song playback starts. */
export function getCountInLiveState(
  audioNow: number,
  countInStartAudioTime: number,
  plan: CountInPlan,
): CountInLiveState | null {
  const songStartAudioTime = countInStartAudioTime + plan.totalDurationSec;
  if (audioNow >= songStartAudioTime) return null;

  const elapsed = Math.max(0, audioNow - countInStartAudioTime);
  const beatIndex = Math.min(plan.totalBeats - 1, Math.floor(elapsed / plan.beatDurationSec));
  const currentBeat = (beatIndex % plan.beatsPerBar) + 1;
  return {
    currentBeat,
    beatsPerBar: plan.beatsPerBar,
    totalBeats: plan.totalBeats,
    beatsRemaining: plan.totalBeats - beatIndex,
    bpm: Math.round(plan.bpm),
  };
}
