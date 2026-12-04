import type { MetronomeSound, Subdivision } from '../domain/types';
import { getSharedAudioContext } from './audioContext';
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
}

export interface MetronomeStepInfo {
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
  private currentTick = 0;
  private barIndex = 0;
  private barStartAudioTime = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;
  private uiTimeouts = new Set<number>();

  public isPlaying = false;
  public tempo: number;
  public beatsPerBar: number;
  public subdivision: Subdivision;
  public halfNoteClick = false;
  public volume: number;
  public soundType: MetronomeSound;
  public onTick: ((info: MetronomeTickInfo) => void) | null = null;
  /** Fires at lookahead schedule time on the exact Web Audio clock for every grid tick. */
  public onStep: ((info: MetronomeStepInfo) => void) | null = null;
  /** Fires when playback stops (including externally via `stopAllWebMetronomes()`). */
  public onStop: (() => void) | null = null;

  constructor(options: MetronomeOptions = {}) {
    this.tempo = options.tempo ?? 120;
    this.beatsPerBar = options.beatsPerBar ?? 4;
    this.subdivision = options.subdivision ?? 1;
    this.volume = options.volume ?? 0.85;
    this.soundType = options.soundType ?? 'woodblock';
  }

  public start(): number {
    if (this.isPlaying) return this.barStartAudioTime;
    claimActiveWebMetronome(this);
    this.audioContext = getSharedAudioContext();
    if (this.audioContext.state === 'suspended') {
      void this.audioContext.resume();
    }
    const bus = this.audioContext.createGain();
    bus.gain.setValueAtTime(1, this.audioContext.currentTime);
    bus.connect(this.audioContext.destination);
    this.outputBus = bus;

    this.isPlaying = true;
    this.currentTick = 0;
    this.barIndex = 0;
    this.nextNoteTime = this.audioContext.currentTime + 0.06;
    this.barStartAudioTime = this.nextNoteTime;
    this.scheduleLoop();
    return this.barStartAudioTime;
  }

  public stop(): void {
    const wasPlaying = this.isPlaying;
    this.isPlaying = false;
    releaseActiveWebMetronome(this);
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.uiTimeouts.forEach((id) => window.clearTimeout(id));
    this.uiTimeouts.clear();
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
    if (wasPlaying) {
      this.onStop?.();
    }
  }

  public getCurrentAudioTime(): number {
    return this.audioContext?.currentTime ?? 0;
  }

  public setTempo(bpm: number): void {
    this.tempo = Math.max(30, Math.min(300, Math.round(bpm)));
  }

  public setBeatsPerBar(beats: number): void {
    this.beatsPerBar = Math.max(1, Math.min(8, beats));
  }

  public setSubdivision(sub: Subdivision): void {
    this.subdivision = sub;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  public setSoundType(sound: MetronomeSound): void {
    this.soundType = sound;
  }

  private scheduleLoop(): void {
    if (!this.isPlaying || !this.audioContext) return;
    while (this.nextNoteTime < this.audioContext.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleTick(this.currentTick, this.nextNoteTime);
      this.advanceTick();
    }
    this.timerId = window.setTimeout(() => this.scheduleLoop(), LOOKAHEAD_MS);
  }

  private advanceTick(): void {
    this.nextNoteTime += 60 / this.tempo / TICKS_PER_BEAT;
    this.currentTick++;
    if (this.currentTick >= this.beatsPerBar * TICKS_PER_BEAT) {
      this.currentTick = 0;
      this.barIndex++;
      this.barStartAudioTime = this.nextNoteTime;
    }
  }

  private scheduleTick(tick: number, audioTime: number): void {
    if (!this.audioContext) return;

    const barDurationSec = (60 / this.tempo) * this.beatsPerBar;
    this.onStep?.({
      tick,
      barIndex: this.barIndex,
      audioTime,
      barStartAudioTime: this.barStartAudioTime,
      barDurationSec,
    });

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

    if (this.onTick) {
      const delayMs = Math.max(0, (audioTime - this.audioContext.currentTime) * 1000);
      const id = window.setTimeout(() => {
        this.uiTimeouts.delete(id);
        this.onTick?.({ isAccent, isBeat, isSubdivision, beatIndex });
      }, delayMs);
      this.uiTimeouts.add(id);
    }

    if (this.volume <= 0) return;
    const gain = isAccent ? this.volume : isBeat ? this.volume * 0.78 : this.volume * 0.38;
    this.triggerClick(audioTime, gain, isAccent, isBeat);
  }

  private triggerClick(time: number, gain: number, isAccent: boolean, isBeat: boolean): void {
    const ctx = this.audioContext;
    if (!ctx) return;
    triggerMetronomeClick(ctx, this.outputBus ?? ctx.destination, time, gain, this.soundType, isAccent, isBeat);
  }
}
