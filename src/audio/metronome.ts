import { metronomeTone, type MetronomeSound, type Subdivision } from '../domain/types';
import {
  METRONOME_BPM_RANGE, STUDIO_NOTE_TICKS, studioBarTicks, studioPulses, studioTempoNote,
  type StudioMetronomePattern, type StudioPulse,
} from '../domain/studioMetronome';
import { getSharedAudioContext, unlockAudioContextSynchronously } from './audioContext';
import { audioOutputTime, OutputCues, retireStalledAudioContext, watchAudioClock } from './playbackClock';
import { acquirePlaybackOutput, releasePlaybackOutput } from './playbackOutput';
import { triggerMetronomeClick } from './clickSynth';

export const TICKS_PER_BEAT = 12;
const SUBDIVISION_TICKS: Record<Subdivision, number> = { 1: 12, 2: 6, 3: 4, 4: 3 };
const SCHEDULE_AHEAD_SEC = 0.1;
const LOOKAHEAD_MS = 25;

export interface MetronomeTickInfo {
  isAccent: boolean;
  isBeat: boolean;
  isSubdivision: boolean;
  beatIndex: number;
  studioTick?: number;
  barIndex?: number;
}

export interface MetronomeStepInfo {
  ticksPerBeat: number;
  tick: number;
  barIndex: number;
  audioTime: number;
  barStartAudioTime: number;
  barDurationSec: number;
}

export interface MetronomeOptions {
  tempo?: number;
  beatsPerBar?: number;
  subdivision?: Subdivision;
  volume?: number;
  soundType?: MetronomeSound;
  accentSound?: MetronomeSound;
}

/** Tracks the currently playing Web Audio metronome so two engines can never overlap. */
let activeWebMetronome: MetronomeEngine | null = null;

function claimActiveWebMetronome(engine: MetronomeEngine): void {
  if (activeWebMetronome && activeWebMetronome !== engine) {
    activeWebMetronome.stop();
  }
  activeWebMetronome = engine;
}

function releaseActiveWebMetronome(engine: MetronomeEngine): void {
  if (activeWebMetronome === engine) {
    activeWebMetronome = null;
  }
}

/** Immediately stops any running Web Audio metronome (e.g. before starting native CoreAudio). */
export function stopAllWebMetronomes(): void {
  activeWebMetronome?.stop();
  activeWebMetronome = null;
}

/** Drift-free Web Audio lookahead metronome engine with audio-clock step scheduling. */
export class MetronomeEngine {
  private audioContext: AudioContext | null = null;
  private outputBus: GainNode | null = null;
  private stalled?: () => boolean;
  private retried = false;
  private healthyAfter = Infinity;
  private currentTick = 0;
  private barIndex = 0;
  private barStartAudioTime = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;
  private cues = new OutputCues();
  private studio: {
    pattern: StudioMetronomePattern;
    ticksPerTempoBeat: number;
    barTicks: number;
    pulses: Map<number, StudioPulse>;
  } | null = null;

  public isPlaying = false;
  public tempo: number;
  public beatsPerBar: number;
  public subdivision: Subdivision;
  public halfNoteClick = false;
  public volume: number;
  public soundType: MetronomeSound;
  public accentSound?: MetronomeSound;
  public onTick: ((info: MetronomeTickInfo) => void) | null = null;
  /** Fires at lookahead schedule time on the exact Web Audio clock for every grid tick. */
  public onStep: ((info: MetronomeStepInfo) => void) | null = null;
  /** Fires when playback stops (including externally via `stopAllWebMetronomes()`). */
  public onStop: (() => void) | null = null;

  constructor(options: MetronomeOptions = {}) {
    this.tempo =
      typeof options.tempo === 'number' && Number.isFinite(options.tempo)
        ? Math.max(METRONOME_BPM_RANGE.min, Math.min(METRONOME_BPM_RANGE.max, options.tempo))
        : 120;
    this.beatsPerBar =
      typeof options.beatsPerBar === 'number' && Number.isFinite(options.beatsPerBar)
        ? Math.max(1, Math.min(8, Math.round(options.beatsPerBar)))
        : 4;
    this.subdivision = options.subdivision ?? 1;
    this.volume =
      typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? Math.max(0, Math.min(1, options.volume))
        : 0.85;
    this.soundType = options.soundType ?? 'woodblock';
    this.accentSound = options.accentSound;
  }

  public start(): number {
    if (this.isPlaying) return this.barStartAudioTime;
    claimActiveWebMetronome(this);
    this.retried = false;
    this.isPlaying = true;
    try {
      return this.startClock();
    } catch {
      this.clearOutput(true);
      this.stop();
      return 0;
    }
  }

  private startClock(): number {
    // Step consumers schedule backing and grade input against the shared clock.
    this.audioContext = this.onStep ? getSharedAudioContext() : acquirePlaybackOutput(this);
    unlockAudioContextSynchronously(this.audioContext);
    this.stalled = watchAudioClock(this.audioContext);
    const bus = this.audioContext.createGain();
    bus.gain.setValueAtTime(1, this.audioContext.currentTime);
    bus.connect(this.audioContext.destination);
    this.outputBus = bus;

    this.currentTick = 0;
    this.barIndex = 0;
    this.refreshStudioBar();
    this.nextNoteTime = this.audioContext.currentTime + 0.06;
    this.barStartAudioTime = this.nextNoteTime;
    this.healthyAfter = this.nextNoteTime + 0.25;
    this.scheduleLoop();
    return this.barStartAudioTime;
  }

  public stop(): void {
    const wasPlaying = this.isPlaying;
    this.isPlaying = false;
    releaseActiveWebMetronome(this);
    this.clearOutput();
    if (wasPlaying) this.onStop?.();
  }

  private clearOutput(stalled = false): void {
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.cues.clear();
    if (this.outputBus) {
      try {
        if (this.audioContext) {
          this.outputBus.gain.setValueAtTime(0, this.audioContext.currentTime);
        }
        this.outputBus.disconnect();
      } catch {
        // Ignore if AudioContext is already closed
      }
      this.outputBus = null;
    }
    this.stalled = undefined;
    this.healthyAfter = Infinity;
    releasePlaybackOutput(this, stalled);
  }

  public getOutputAudioTime(): number {
    return this.audioContext ? audioOutputTime(this.audioContext) : 0;
  }

  public getCurrentAudioTime(): number {
    return this.audioContext?.currentTime ?? 0;
  }

  public setTempo(bpm: number): void {
    if (!Number.isFinite(bpm)) return;
    const tempo = Math.round(bpm);
    this.tempo = Math.max(METRONOME_BPM_RANGE.min, Math.min(METRONOME_BPM_RANGE.max, tempo));
  }

  public setBeatsPerBar(beats: number): void {
    if (!Number.isFinite(beats)) return;
    this.beatsPerBar = Math.max(1, Math.min(8, Math.round(beats)));
  }

  public setSubdivision(sub: Subdivision): void {
    this.subdivision = sub;
  }

  public setStudioPattern(pattern: StudioMetronomePattern | undefined): void {
    if (pattern && !this.studio) this.setTempo(this.tempo);
    if (this.studio?.pattern.meter !== pattern?.meter) {
      this.currentTick = 0;
      this.barIndex = 0;
      this.barStartAudioTime = this.nextNoteTime;
    }
    this.studio = pattern ? {
      pattern,
      ticksPerTempoBeat: STUDIO_NOTE_TICKS[studioTempoNote(pattern.meter)],
      barTicks: studioBarTicks(pattern.meter),
      pulses: new Map(),
    } : null;
    this.refreshStudioBar();
  }

  private refreshStudioBar(): void {
    if (!this.studio) return;
    this.studio.pulses.clear();
    for (const pulse of studioPulses(this.studio.pattern, this.barIndex)) {
      this.studio.pulses.set(pulse.tick, pulse);
    }
  }

  public setVolume(vol: number): void {
    if (!Number.isFinite(vol)) return;
    this.volume = Math.max(0, Math.min(1, vol));
  }

  public setSoundType(sound: MetronomeSound, accentSound?: MetronomeSound): void {
    this.soundType = sound;
    this.accentSound = accentSound;
  }

  private scheduleLoop(): void {
    if (!this.isPlaying || !this.audioContext) return;
    if (this.stalled?.()) {
      const stalledCtx = this.audioContext;
      this.clearOutput(true);
      const canRecoverShared = !this.onStep || retireStalledAudioContext(stalledCtx);
      if (canRecoverShared && !this.retried) {
        this.retried = true;
        try {
          this.startClock();
          return;
        } catch {
          // The host refused a fresh output. Reset the transport for the next tap.
        }
      }
      this.stop();
      return;
    }
    if (this.retried && this.audioContext.currentTime >= this.healthyAfter) {
      this.retried = false;
    }
    // A backgrounded timer can miss an entire passage. Never play queued beats in a burst.
    if (this.nextNoteTime < this.audioContext.currentTime - SCHEDULE_AHEAD_SEC) {
      const gap = this.audioContext.currentTime + 0.06 - this.nextNoteTime;
      this.nextNoteTime += gap;
      this.barStartAudioTime += gap;
    }
    while (this.nextNoteTime < this.audioContext.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleTick(this.currentTick, this.nextNoteTime);
      this.advanceTick();
    }
    this.timerId = window.setTimeout(() => this.scheduleLoop(), LOOKAHEAD_MS);
  }

  private advanceTick(): void {
    const ticksPerBeat = this.studio?.ticksPerTempoBeat ?? TICKS_PER_BEAT;
    this.nextNoteTime += 60 / this.tempo / ticksPerBeat;
    this.currentTick++;
    if (this.currentTick >= (this.studio?.barTicks ?? this.beatsPerBar * TICKS_PER_BEAT)) {
      this.currentTick = 0;
      this.barIndex++;
      this.barStartAudioTime = this.nextNoteTime;
      this.refreshStudioBar();
    }
  }

  private scheduleTick(tick: number, audioTime: number): void {
    if (!this.audioContext) return;

    const beats = this.studio ? this.studio.barTicks / this.studio.ticksPerTempoBeat : this.beatsPerBar;
    const barDurationSec = (60 / this.tempo) * beats;
    this.onStep?.({
      ticksPerBeat: this.studio?.ticksPerTempoBeat ?? TICKS_PER_BEAT,
      tick,
      barIndex: this.barIndex,
      audioTime,
      barStartAudioTime: this.barStartAudioTime,
      barDurationSec,
    });

    if (this.studio) {
      const pulse = this.studio.pulses.get(tick);
      if (pulse) {
        this.schedulePulse(audioTime, {
          isAccent: pulse.state === 'accent', isBeat: pulse.main, isSubdivision: !pulse.main,
          beatIndex: pulse.beatIndex, studioTick: tick, barIndex: this.barIndex,
        }, pulse.state !== 'off');
      }
      return;
    }

    const isBeat = tick % TICKS_PER_BEAT === 0;
    const isHalfBeat = tick % (TICKS_PER_BEAT * 2) === 0;
    const isSubdivision = !isBeat && tick % SUBDIVISION_TICKS[this.subdivision] === 0;
    if (this.halfNoteClick) {
      if (!isHalfBeat) return;
    } else if (!isBeat && !isSubdivision) {
      return;
    }

    const isAccent = tick === 0;
    const beatIndex = Math.floor(tick / TICKS_PER_BEAT);
    this.schedulePulse(audioTime, { isAccent, isBeat, isSubdivision, beatIndex }, true);
  }

  private schedulePulse(audioTime: number, info: MetronomeTickInfo, audible: boolean): void {
    if (this.onTick && this.audioContext) {
      this.cues.schedule(this.audioContext, audioTime, () => this.onTick?.(info));
    }

    if (!audible || this.volume <= 0) return;
    // Studio gives every normal dot the same sound. Legacy exercise subdivisions are quieter.
    const fullBeat = info.studioTick !== undefined || info.isBeat;
    const ctx = this.audioContext;
    if (!ctx) return;
    const tone = metronomeTone(this.soundType, this.accentSound, info.isAccent);
    triggerMetronomeClick(ctx, this.outputBus ?? ctx.destination, audioTime, this.volume, tone, info.isAccent, fullBeat);
  }
}
