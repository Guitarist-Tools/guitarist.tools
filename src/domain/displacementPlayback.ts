import { phraseGroups, stepsPerBar, type DisplacementSettings, type RhythmStep } from './displacement';
import { formatSixteenthSlotLabel } from './practiceActivity';
import { gradeHitOffset } from './rhythm';
import { RhythmTelemetryAccumulator } from './telemetryAccumulators';

export function countLabel(phrase: DisplacementSettings, slot: number): string {
  const local = slot % stepsPerBar(phrase.meter);
  return phrase.meter === '4/4'
    ? formatSixteenthSlotLabel(local)
    : `${Math.floor(local / 2) + 1}${local % 2 ? '&' : ''}`;
}

/** Quarter-note BPM is invariant across meters. Step zero follows a one-bar count-in. */
export function createPhraseClock(phrase: DisplacementSettings, bpm: number) {
  const stepMs = 15_000 / (Number.isFinite(bpm) ? Math.max(30, Math.min(300, bpm)) : 90);
  const bar = stepsPerBar(phrase.meter);
  const length = phrase.steps.length;
  const accents = phrase.meter === '4/4' ? [0] : phraseGroups(phrase.grouping).map((g) => g.start);
  const beat = phrase.meter === '4/4' ? 4 : 2;
  const stepAt = (index: number) => {
    const slot = index < 0 ? index + bar : index % length;
    const local = slot % bar;
    const phase: 'count' | 'listen' | 'play' = index < 0 ? 'count'
      : phrase.mode === 'echo' && Math.floor(index / length) % 2 === 0 ? 'listen' : 'play';
    const attack = phrase.steps[slot] ?? 0;
    const click: RhythmStep = accents.includes(local) ? 2 : local % beat === 0 ? 1 : 0;
    return {
      slot, phase, click,
      chug: phase === 'listen' || (phase === 'play' && phrase.mode === 'loop') ? attack : 0,
      target: phase === 'play' ? attack : 0,
    };
  };
  return { stepAt, stepMs, bar, length, barMs: bar * stepMs, phraseMs: length * stepMs };
}

export type PhraseClock = ReturnType<typeof createPhraseClock>;
export type PhraseStep = ReturnType<PhraseClock['stepAt']>;
export type StepResult = 'tight' | 'close' | 'miss' | 'extra';

export class DisplacementScore {
  readonly telemetry = new RhythmTelemetryAccumulator();
  readonly results: (StepResult | undefined)[] = [];
  cycles = 0;
  extras = 0;
  usedInput = false;

  reset() {
    this.telemetry.reset();
    this.results.length = 0;
    this.cycles = 0;
    this.extras = 0;
    this.usedInput = false;
  }

  snapshot(bpm: number) {
    const metrics = this.telemetry.toMetrics(bpm);
    return {
      metrics: { ...metrics, completedCycles: this.cycles, usedGuitarInput: this.usedInput },
      missed: (metrics.misses ?? 0) - this.extras,
      extras: this.extras,
      results: this.results.slice(),
    };
  }
}

/**
 * One transport run. Keep the score across short pauses. A small lookbehind lets compensated
 * microphone timestamps arrive before closing a cell, including across the loop boundary.
 */
export class PhraseGrader {
  private readonly buckets = new Map<number, number[]>();
  private cursor = 0;
  private readonly phrase: DisplacementSettings;
  private readonly clock: PhraseClock;
  private readonly score: DisplacementScore;

  constructor(phrase: DisplacementSettings, clock: PhraseClock, score: DisplacementScore) {
    this.phrase = phrase;
    this.clock = clock;
    this.score = score;
  }

  onset(elapsedMs: number, guitar = false): void {
    if (!Number.isFinite(elapsedMs)) return;
    const { stepAt, stepMs } = this.clock;
    let index = Math.round(elapsedMs / stepMs);
    // Include the last half of a response's final cell, before the next call begins.
    if (elapsedMs < index * stepMs && stepAt(index).phase === 'listen') index -= 1;
    if (index < this.cursor || index > this.cursor + 64 || stepAt(index).phase !== 'play') return;
    const offsets = this.buckets.get(index) ?? [];
    if (offsets.length >= 16) return;
    offsets.push(elapsedMs - index * stepMs);
    this.buckets.set(index, offsets);
    if (guitar) this.score.usedInput = true;
  }

  advance(elapsedMs: number, stopping = false): boolean {
    if (!Number.isFinite(elapsedMs)) return false;
    const { stepMs, stepAt, length } = this.clock;
    const last = Math.floor((elapsedMs - (stopping ? 0 : 150)) / stepMs - 0.5);
    if (!Number.isSafeInteger(last)) return false;
    const before = this.cursor;
    // Skip unscheduled time after a background tab sleeps.
    if (last - this.cursor > 64) {
      this.buckets.clear();
      this.cursor = last;
    }
    const score = this.score;
    while (this.cursor <= last || (stopping && this.buckets.has(this.cursor))) {
      const index = this.cursor++;
      const { slot, target, phase } = stepAt(index);
      if (phase !== 'play') continue;
      const offsets = this.buckets.get(index) ?? [];
      this.buckets.delete(index);
      const label = `${Math.floor(slot / this.clock.bar) + 1} · ${countLabel(this.phrase, slot)}`;
      const nearest = offsets.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      let extras = offsets.length;
      score.results[slot] = undefined;
      if (target) {
        const matched = nearest !== undefined && Math.abs(nearest) <= stepMs / 2;
        const grade = matched ? gradeHitOffset(nearest).grade : 'off';
        score.telemetry.recordHit({ grade, slotLabel: label, deltaMs: matched ? nearest : undefined });
        score.results[slot] = grade === 'off' ? 'miss' : grade;
        if (matched) extras -= 1;
      }
      for (let i = 0; i < extras; i++) {
        score.telemetry.recordHit({ grade: 'off', slotLabel: `+ ${label}` });
        score.results[slot] = 'extra';
        score.extras += 1;
      }
      if (slot === length - 1) score.cycles += 1;
    }
    return before !== this.cursor;
  }
}
