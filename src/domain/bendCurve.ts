import { midiToFrequencyHz, type BendPrompt } from './bending';
import { BEND_CURVE_SHAPES, type BendCurveShapeId, type BendCurveShapeSpec } from './bendSettings';

export { BEND_CURVE_SHAPES, type BendCurveShapeId, type BendCurveShapeSpec } from './bendSettings';

export interface BendCurvePoint {
  readonly t: number;
  readonly targetCents: number;
  readonly slopeFactor: number;
}

export interface BendCurveSample {
  readonly t: number;
  readonly centsAboveBase: number;
  readonly targetCents: number;
  readonly errorCents: number;
  readonly inCorridor: boolean;
}

export type BendCurveStatus = 'ready' | 'tracking' | 'complete';

export interface BendCurveSnapshot {
  readonly status: BendCurveStatus;
  readonly progress: number;
  readonly centsAboveBase: number | null;
  readonly targetCentsNow: number;
  readonly errorCents: number | null;
  readonly inCorridor: boolean;
  readonly accuracyPct: number;
  readonly rmsErrorCents: number | null;
  readonly avgSignedErrorCents: number | null;
  readonly passed: boolean;
  readonly justCompleted: boolean;
  readonly samples: readonly BendCurveSample[];
}

export const CURVE_PASS_ACCURACY_PCT = 72;
const CURVE_MIN_SAMPLES_FOR_PASS = 6;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const u = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return u * u * (3 - 2 * u);
}

/**
 * Evaluates the target pitch height (in cents above the unbent base note) and normalized
 * ramp slope factor (`0` on steady plateaus, up to `1` on steep transitions) at normalized time `t ∈ [0, 1]`.
 */
export function evaluateBendCurveTarget(
  shapeId: BendCurveShapeId,
  progress01: number,
  targetCents: number,
): BendCurvePoint {
  const t = clamp01(progress01);

  switch (shapeId) {
    case 'bend-hold': {
      const ramp = smoothstep(0.12, 0.38, t);
      const inRamp = t > 0.12 && t < 0.38;
      return {
        t,
        targetCents: ramp * targetCents,
        slopeFactor: inRamp ? 1 : 0,
      };
    }

    case 'bend-release': {
      if (t <= 0.56) {
        const up = smoothstep(0.1, 0.34, t);
        const inUp = t > 0.1 && t < 0.34;
        return { t, targetCents: up * targetCents, slopeFactor: inUp ? 1 : 0 };
      }
      const down = 1 - smoothstep(0.56, 0.84, t);
      const inDown = t > 0.56 && t < 0.84;
      return { t, targetCents: down * targetCents, slopeFactor: inDown ? 1 : 0 };
    }

    case 'pre-bend-release': {
      const down = 1 - smoothstep(0.3, 0.72, t);
      const inDown = t > 0.3 && t < 0.72;
      return { t, targetCents: down * targetCents, slopeFactor: inDown ? 1 : 0 };
    }

    case 'vibrato': {
      if (t < 0.32) {
        const up = smoothstep(0.1, 0.32, t);
        const inUp = t > 0.1 && t < 0.32;
        return { t, targetCents: up * targetCents, slopeFactor: inUp ? 1 : 0 };
      }
      const vibPhase = (t - 0.32) / 0.68;
      const amp = Math.min(28, Math.max(16, targetCents * 0.14));
      const envelope = smoothstep(0, 0.12, vibPhase);
      const wave = Math.sin(vibPhase * Math.PI * 2 * 3.5) * amp * envelope;
      return {
        t,
        targetCents: targetCents + wave,
        slopeFactor: 0.45,
      };
    }
  }
}

/**
 * Generates evenly spaced points along a bend curve profile for SVG envelope rendering.
 */
export function sampleBendCurveProfile(
  shapeId: BendCurveShapeId,
  targetCents: number,
  sampleCount = 96,
): BendCurvePoint[] {
  const count = Math.max(8, Math.round(sampleCount));
  const out: BendCurvePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    out.push(evaluateBendCurveTarget(shapeId, t, targetCents));
  }
  return out;
}

/**
 * Computes effective corridor half-width in cents at a curve point.
 * Gives slight extra breathing room during fast bend transitions while enforcing strict
 * `toleranceCents` on sustained plateaus.
 */
export function getCorridorToleranceCents(baseToleranceCents: number, slopeFactor: number): number {
  const rampBonus = slopeFactor * Math.max(14, baseToleranceCents * 0.9);
  return baseToleranceCents + rampBonus;
}

export function getBendCurveShapeSpec(shapeId: BendCurveShapeId): BendCurveShapeSpec {
  return BEND_CURVE_SHAPES.find((s) => s.id === shapeId) ?? BEND_CURVE_SHAPES[0]!;
}

/**
 * Stateful real-time tracker that grades continuous guitar pitch against a target bend curve.
 * Automatically arms and triggers the sweep when the guitarist strikes the starting pitch,
 * tracks live corridor accuracy, and emits a final score when the sweep finishes.
 */
export class BendCurveTracker {
  private prompt: BendPrompt;
  private shapeId: BendCurveShapeId;
  private toleranceCents: number;
  private durationMs: number;

  private status: BendCurveStatus = 'ready';
  private startTimeMs: number | null = null;
  private samples: BendCurveSample[] = [];
  private lastCentsAboveBase: number | null = null;
  private lastProgress = 0;

  constructor(
    prompt: BendPrompt,
    shapeId: BendCurveShapeId = 'bend-release',
    toleranceCents = 15,
    durationMs?: number,
  ) {
    this.prompt = prompt;
    this.shapeId = shapeId;
    this.toleranceCents = toleranceCents;
    this.durationMs = durationMs ?? getBendCurveShapeSpec(shapeId).defaultDurationMs;
  }

  public configure(opts: {
    prompt?: BendPrompt;
    shapeId?: BendCurveShapeId;
    toleranceCents?: number;
    durationMs?: number;
    reset?: boolean;
  }): void {
    if (opts.prompt) this.prompt = opts.prompt;
    if (opts.shapeId) this.shapeId = opts.shapeId;
    if (opts.toleranceCents !== undefined) this.toleranceCents = opts.toleranceCents;
    if (opts.durationMs !== undefined) this.durationMs = Math.max(1200, Math.min(6000, opts.durationMs));
    if (opts.reset !== false) {
      this.reset();
    }
  }

  public reset(): void {
    this.status = 'ready';
    this.startTimeMs = null;
    this.samples = [];
    this.lastCentsAboveBase = null;
    this.lastProgress = 0;
  }

  /** Manually starts the curve sweep at `nowMs` (optional; striking the note also auto-starts). */
  public startAt(nowMs: number): BendCurveSnapshot {
    this.status = 'tracking';
    this.startTimeMs = nowMs;
    this.samples = [];
    this.lastProgress = 0;
    return this.buildSnapshot(0, this.lastCentsAboveBase, false);
  }

  /** Advances the sweep clock even during silence so the playhead smoothly finishes the cycle. */
  public advanceClock(nowMs: number): BendCurveSnapshot {
    if (this.status !== 'tracking' || this.startTimeMs === null) {
      return this.buildSnapshot(this.lastProgress, this.lastCentsAboveBase, false);
    }
    const rawProgress = (nowMs - this.startTimeMs) / this.durationMs;
    if (rawProgress >= 1) {
      this.status = 'complete';
      this.lastProgress = 1;
      return this.buildSnapshot(1, this.lastCentsAboveBase, true);
    }
    this.lastProgress = clamp01(rawProgress);
    return this.buildSnapshot(this.lastProgress, this.lastCentsAboveBase, false);
  }

  public update(frequencyHz: number, nowMs: number): BendCurveSnapshot {
    if (this.status === 'complete') {
      return this.buildSnapshot(1, this.lastCentsAboveBase, false);
    }

    if (!Number.isFinite(frequencyHz) || frequencyHz < 55 || frequencyHz > 1650) {
      return this.advanceClock(nowMs);
    }

    const baseHz = midiToFrequencyHz(this.prompt.baseMidi);
    const centsAboveBase = 1200 * Math.log2(frequencyHz / baseHz);
    const minTrackable = -85;
    const maxTrackable = this.prompt.targetCents + 160;
    if (centsAboveBase < minTrackable || centsAboveBase > maxTrackable) {
      return this.advanceClock(nowMs);
    }

    this.lastCentsAboveBase = centsAboveBase;

    // Auto-start when the guitarist strikes the expected starting pitch zone
    if (this.status === 'ready') {
      const startTarget = evaluateBendCurveTarget(this.shapeId, 0, this.prompt.targetCents).targetCents;
      const startTriggerRadius = this.shapeId === 'pre-bend-release' ? 65 : Math.max(65, this.prompt.targetCents * 0.55);
      if (Math.abs(centsAboveBase - startTarget) <= startTriggerRadius) {
        this.status = 'tracking';
        this.startTimeMs = nowMs;
        this.samples = [];
      } else {
        return this.buildSnapshot(0, centsAboveBase, false);
      }
    }

    const rawProgress = (nowMs - (this.startTimeMs ?? nowMs)) / this.durationMs;
    const t = clamp01(rawProgress);
    this.lastProgress = t;

    const pt = evaluateBendCurveTarget(this.shapeId, t, this.prompt.targetCents);
    const errorCents = centsAboveBase - pt.targetCents;
    const effectiveTolerance = getCorridorToleranceCents(this.toleranceCents, pt.slopeFactor);
    const inCorridor = Math.abs(errorCents) <= effectiveTolerance;

    this.samples.push({
      t,
      centsAboveBase,
      targetCents: pt.targetCents,
      errorCents,
      inCorridor,
    });

    if (rawProgress >= 1) {
      this.status = 'complete';
      return this.buildSnapshot(1, centsAboveBase, true);
    }

    return this.buildSnapshot(t, centsAboveBase, false);
  }

  public getSnapshot(): BendCurveSnapshot {
    return this.buildSnapshot(this.lastProgress, this.lastCentsAboveBase, false);
  }

  private buildSnapshot(
    progress: number,
    centsAboveBase: number | null,
    justCompleted: boolean,
  ): BendCurveSnapshot {
    const pt = evaluateBendCurveTarget(this.shapeId, progress, this.prompt.targetCents);
    const errorCents = centsAboveBase !== null ? centsAboveBase - pt.targetCents : null;
    const effectiveTolerance = getCorridorToleranceCents(this.toleranceCents, pt.slopeFactor);
    const inCorridor = errorCents !== null && Math.abs(errorCents) <= effectiveTolerance;

    const count = this.samples.length;
    const hits = this.samples.reduce((acc, s) => acc + (s.inCorridor ? 1 : 0), 0);
    const accuracyPct = count > 0 ? Math.round((hits / count) * 100) : 0;
    const rmsErrorCents =
      count > 0
        ? Math.round(
            Math.sqrt(this.samples.reduce((acc, s) => acc + s.errorCents * s.errorCents, 0) / count) * 10,
          ) / 10
        : null;
    const avgSignedErrorCents =
      count > 0
        ? Math.round((this.samples.reduce((acc, s) => acc + s.errorCents, 0) / count) * 10) / 10
        : null;

    const passed =
      this.status === 'complete' &&
      count >= CURVE_MIN_SAMPLES_FOR_PASS &&
      accuracyPct >= CURVE_PASS_ACCURACY_PCT;

    return {
      status: this.status,
      progress,
      centsAboveBase,
      targetCentsNow: pt.targetCents,
      errorCents,
      inCorridor,
      accuracyPct,
      rmsErrorCents,
      avgSignedErrorCents,
      passed,
      justCompleted,
      samples: [...this.samples],
    };
  }
}
