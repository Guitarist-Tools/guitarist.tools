/** Each cell spans one sixteenth, including in the two eighth-note meters. */
export type RhythmStep = 0 | 1 | 2;
export const GROUPINGS = {
  '4/4': ['2+2+2+2'],
  '5/8': ['2+3', '3+2'],
  '7/8': ['2+2+3', '3+2+2'],
} as const;
export type PhraseMeter = keyof typeof GROUPINGS;

export interface DisplacementSettings {
  readonly meter: PhraseMeter;
  readonly bars: 1 | 2;
  readonly grouping: (typeof GROUPINGS)[PhraseMeter][number];
  readonly mode: 'loop' | 'echo';
  readonly steps: readonly RhythmStep[];
}

export const DEFAULT_DISPLACEMENT: DisplacementSettings = {
  meter: '4/4', bars: 1, grouping: '2+2+2+2', mode: 'loop',
  steps: [0, 2, 0, 1, 0, 0, 2, 0, 1, 0, 0, 2, 0, 1, 0, 0],
};

export const SEVEN_EIGHT_RIFF: DisplacementSettings = {
  meter: '7/8', bars: 1, grouping: '2+2+3', mode: 'loop',
  steps: [2, 0, 0, 1, 2, 0, 1, 0, 2, 1, 1, 0, 1, 0],
};

export function stepsPerBar(meter: PhraseMeter): number {
  return meter === '4/4' ? 16 : meter === '5/8' ? 10 : 14;
}

export function normalizeDisplacementSettings(raw: unknown): DisplacementSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_DISPLACEMENT;
  const input = raw as Partial<DisplacementSettings>;
  const meter = input.meter === '5/8' || input.meter === '7/8' ? input.meter : '4/4';
  const groups = GROUPINGS[meter];
  const grouping = groups.find((group) => group === input.grouping) ?? groups[0];
  const bars = input.bars === 2 ? 2 : 1;
  const mode = input.mode === 'echo' ? 'echo' : 'loop';
  const size = stepsPerBar(meter);
  const pattern = meter === '7/8' ? SEVEN_EIGHT_RIFF : DEFAULT_DISPLACEMENT;
  const source = Array.isArray(input.steps) && input.steps.length ? input.steps : null;
  const steps = Array.from({ length: size * bars }, (_, i): RhythmStep => {
    const step = source ? source[i] : pattern.steps[i % size];
    return step === 1 || step === 2 ? step : 0;
  });
  return { meter, bars, mode, grouping, steps };
}

export function phraseGroups(grouping: DisplacementSettings['grouping']) {
  let start = 0;
  return grouping.split('+').map((eighths) => {
    const length = Number(eighths) * 2;
    const group = { start, length };
    start += length;
    return group;
  });
}

/** Resize bars separately so a new meter never moves an attack into an adjacent bar. */
export function resizePhrase(
  phrase: DisplacementSettings,
  meter: PhraseMeter,
  bars: 1 | 2,
): DisplacementSettings {
  const oldSize = stepsPerBar(phrase.meter);
  const size = stepsPerBar(meter);
  const steps = Array.from({ length: size * bars }, (_, i) => {
    const bar = Math.floor(i / size) % phrase.bars;
    return i % size < oldSize ? phrase.steps[bar * oldSize + (i % size)] : 0;
  });
  return normalizeDisplacementSettings({ ...phrase, meter, bars, steps });
}

/** Move group accents among existing attacks. Never fill rests or move the notes themselves. */
export function regroupPhrase(phrase: DisplacementSettings, grouping: string): DisplacementSettings {
  const next = normalizeDisplacementSettings({ ...phrase, grouping });
  const before = phraseGroups(phrase.grouping);
  const after = phraseGroups(next.grouping);
  const steps = phrase.steps.map((step, i): RhythmStep => {
    const slot = i % stepsPerBar(phrase.meter);
    if (!step) return 0;
    if (after.some(({ start }) => start === slot)) return 2;
    return before.some(({ start }) => start === slot) ? 1 : step;
  });
  return { ...next, steps };
}
