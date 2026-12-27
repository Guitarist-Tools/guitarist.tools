import {
  attachProportionalStage,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
  type LandingInstrument,
} from './landingMockShell';

type TunerViewMode = 'poly' | 'strobe' | 'intonation';
type TemperamentId = '12tet' | 'sweet' | 'buzz' | 'ji' | 'meantone';
type PresetId = 'bb7' | 'std6' | 'std8' | 'ext10' | 'bass5' | 'bass4' | 'bass6' | 'bass7';

interface TunerStringDef {
  readonly label: string;
  readonly pitch: string;
  readonly midi: number;
  readonly strumCents: number;
  readonly openCents: number;
  readonly twelfthCents: number;
}

interface TunerPresetDef {
  readonly id: PresetId;
  readonly instrument: LandingInstrument;
  readonly shortLabel: string;
  readonly name: string;
  readonly strings: readonly TunerStringDef[];
}

interface TemperamentDef {
  readonly id: TemperamentId;
  readonly label: string;
  readonly fullName: string;
  readonly offsetsByPc: Readonly<Record<number, number>>;
}

const PRESETS: readonly TunerPresetDef[] = [
  {
    id: 'bb7',
    instrument: 'guitar',
    shortLabel: '7-Str Bb',
    name: '7-String Bb Standard',
    strings: [
      { label: 'A#1', pitch: 'A#', midi: 34, strumCents: -1.1, openCents: 3.0, twelfthCents: 2.5 },
      { label: 'D#2', pitch: 'D#', midi: 39, strumCents: -0.4, openCents: 1.1, twelfthCents: 0.7 },
      { label: 'G#2', pitch: 'G#', midi: 44, strumCents: 0.5, openCents: 1.2, twelfthCents: 1.9 },
      { label: 'C#3', pitch: 'C#', midi: 49, strumCents: -0.2, openCents: 2.0, twelfthCents: 1.2 },
      { label: 'F#3', pitch: 'F#', midi: 54, strumCents: -3.4, openCents: 0.6, twelfthCents: -4.2 },
      { label: 'A#3', pitch: 'A#', midi: 58, strumCents: 6.2, openCents: 1.0, twelfthCents: 4.8 },
      { label: 'D#4', pitch: 'D#', midi: 63, strumCents: 0.3, openCents: 1.3, twelfthCents: 0.9 },
    ],
  },
  {
    id: 'std6',
    instrument: 'guitar',
    shortLabel: '6-Str E',
    name: '6-String Standard E',
    strings: [
      { label: 'E2', pitch: 'E', midi: 40, strumCents: -0.8, openCents: 0.9, twelfthCents: 0.6 },
      { label: 'A2', pitch: 'A', midi: 45, strumCents: 0.4, openCents: 0.7, twelfthCents: 1.0 },
      { label: 'D3', pitch: 'D', midi: 50, strumCents: -3.2, openCents: 0.5, twelfthCents: -3.9 },
      { label: 'G3', pitch: 'G', midi: 55, strumCents: 1.1, openCents: 0.8, twelfthCents: 1.2 },
      { label: 'B3', pitch: 'B', midi: 59, strumCents: 5.4, openCents: 1.1, twelfthCents: 5.2 },
      { label: 'E4', pitch: 'E', midi: 64, strumCents: -0.3, openCents: 0.4, twelfthCents: 0.2 },
    ],
  },
  {
    id: 'std8',
    instrument: 'guitar',
    shortLabel: '8-Str F#',
    name: '8-String F# Standard',
    strings: [
      { label: 'F#1', pitch: 'F#', midi: 30, strumCents: -1.4, openCents: 2.2, twelfthCents: 1.8 },
      { label: 'B1', pitch: 'B', midi: 35, strumCents: -0.6, openCents: 1.6, twelfthCents: 1.2 },
      { label: 'E2', pitch: 'E', midi: 40, strumCents: 0.8, openCents: 1.1, twelfthCents: 1.5 },
      { label: 'A2', pitch: 'A', midi: 45, strumCents: 0.2, openCents: 0.9, twelfthCents: 0.8 },
      { label: 'D3', pitch: 'D', midi: 50, strumCents: -4.1, openCents: 0.6, twelfthCents: -3.6 },
      { label: 'G3', pitch: 'G', midi: 55, strumCents: 0.9, openCents: 0.4, twelfthCents: 0.9 },
      { label: 'B3', pitch: 'B', midi: 59, strumCents: 5.1, openCents: 1.2, twelfthCents: 4.9 },
      { label: 'E4', pitch: 'E', midi: 64, strumCents: -0.2, openCents: 0.8, twelfthCents: 0.6 },
    ],
  },
  {
    id: 'ext10',
    instrument: 'guitar',
    shortLabel: '10-Str C#',
    name: '10-String Extended',
    strings: [
      { label: 'C#1', pitch: 'C#', midi: 25, strumCents: -1.6, openCents: 2.4, twelfthCents: 1.9 },
      { label: 'F#1', pitch: 'F#', midi: 30, strumCents: -0.9, openCents: 2.0, twelfthCents: 1.4 },
      { label: 'B1', pitch: 'B', midi: 35, strumCents: 0.6, openCents: 1.4, twelfthCents: 1.7 },
      { label: 'E2', pitch: 'E', midi: 40, strumCents: 0.3, openCents: 1.0, twelfthCents: 0.8 },
      { label: 'A2', pitch: 'A', midi: 45, strumCents: -3.5, openCents: 0.7, twelfthCents: -3.1 },
      { label: 'D3', pitch: 'D', midi: 50, strumCents: 0.7, openCents: 0.6, twelfthCents: 1.0 },
      { label: 'G3', pitch: 'G', midi: 55, strumCents: 4.6, openCents: 0.9, twelfthCents: 4.4 },
      { label: 'B3', pitch: 'B', midi: 59, strumCents: -0.4, openCents: 1.1, twelfthCents: 0.5 },
      { label: 'E4', pitch: 'E', midi: 64, strumCents: 0.8, openCents: 0.5, twelfthCents: 0.9 },
      { label: 'A4', pitch: 'A', midi: 69, strumCents: 0.2, openCents: 0.4, twelfthCents: 0.5 },
    ],
  },
  {
    id: 'bass5',
    instrument: 'bass',
    shortLabel: '5-Str B',
    name: '5-String Bass Low B',
    strings: [
      { label: 'B0', pitch: 'B', midi: 23, strumCents: -1.2, openCents: 2.1, twelfthCents: 1.5 },
      { label: 'E1', pitch: 'E', midi: 28, strumCents: 0.5, openCents: 1.2, twelfthCents: 0.9 },
      { label: 'A1', pitch: 'A', midi: 33, strumCents: -3.6, openCents: 0.8, twelfthCents: -3.4 },
      { label: 'D2', pitch: 'D', midi: 38, strumCents: 4.9, openCents: 0.6, twelfthCents: 4.3 },
      { label: 'G2', pitch: 'G', midi: 43, strumCents: 0.2, openCents: 0.5, twelfthCents: 0.8 },
    ],
  },
  {
    id: 'bass4',
    instrument: 'bass',
    shortLabel: '4-Str E',
    name: '4-String Bass Standard',
    strings: [
      { label: 'E1', pitch: 'E', midi: 28, strumCents: -0.7, openCents: 1.0, twelfthCents: 0.8 },
      { label: 'A1', pitch: 'A', midi: 33, strumCents: -3.1, openCents: 0.7, twelfthCents: -3.0 },
      { label: 'D2', pitch: 'D', midi: 38, strumCents: 4.4, openCents: 0.9, twelfthCents: 4.5 },
      { label: 'G2', pitch: 'G', midi: 43, strumCents: 0.3, openCents: 0.4, twelfthCents: 0.6 },
    ],
  },
  {
    id: 'bass6',
    instrument: 'bass',
    shortLabel: '6-Str B–C',
    name: '6-String Bass B–C',
    strings: [
      { label: 'B0', pitch: 'B', midi: 23, strumCents: -1.1, openCents: 2.0, twelfthCents: 1.6 },
      { label: 'E1', pitch: 'E', midi: 28, strumCents: 0.6, openCents: 1.1, twelfthCents: 0.9 },
      { label: 'A1', pitch: 'A', midi: 33, strumCents: -3.4, openCents: 0.8, twelfthCents: -3.2 },
      { label: 'D2', pitch: 'D', midi: 38, strumCents: 0.4, openCents: 0.5, twelfthCents: 0.7 },
      { label: 'G2', pitch: 'G', midi: 43, strumCents: 5.2, openCents: 0.6, twelfthCents: 4.6 },
      { label: 'C3', pitch: 'C', midi: 48, strumCents: -0.2, openCents: 0.7, twelfthCents: 0.5 },
    ],
  },
  {
    id: 'bass7',
    instrument: 'bass',
    shortLabel: '7-Str F#0',
    name: '7-String Sub-Bass F#0',
    strings: [
      { label: 'F#0', pitch: 'F#', midi: 18, strumCents: -1.5, openCents: 2.6, twelfthCents: 2.1 },
      { label: 'B0', pitch: 'B', midi: 23, strumCents: -0.8, openCents: 1.8, twelfthCents: 1.4 },
      { label: 'E1', pitch: 'E', midi: 28, strumCents: 0.4, openCents: 1.2, twelfthCents: 1.0 },
      { label: 'A1', pitch: 'A', midi: 33, strumCents: -3.8, openCents: 0.9, twelfthCents: -3.5 },
      { label: 'D2', pitch: 'D', midi: 38, strumCents: 0.5, openCents: 0.7, twelfthCents: 0.6 },
      { label: 'G2', pitch: 'G', midi: 43, strumCents: 5.0, openCents: 0.8, twelfthCents: 4.8 },
      { label: 'C3', pitch: 'C', midi: 48, strumCents: 0.1, openCents: 0.5, twelfthCents: 0.3 },
    ],
  },
];

const TEMPERAMENTS: readonly TemperamentDef[] = [
  {
    id: '12tet',
    label: '12-TET',
    fullName: '12-TET (Equal)',
    offsetsByPc: {},
  },
  {
    id: 'sweet',
    label: 'Sweetened',
    fullName: 'Sweetened Electric',
    offsetsByPc: { 4: -1.9, 9: -2.0, 2: -1.0, 7: -0.6, 11: -1.0, 10: -1.8, 3: -1.5, 8: -0.9, 1: -0.8, 6: -0.6 },
  },
  {
    id: 'buzz',
    label: 'Buzz Feiten',
    fullName: 'Buzz Feiten',
    offsetsByPc: { 4: -2.0, 9: -2.0, 2: -1.5, 7: -2.0, 11: -2.0, 10: -2.0, 3: -2.0, 8: -1.8, 1: -1.5, 6: -2.0 },
  },
  {
    id: 'ji',
    label: '5-Limit JI',
    fullName: '5-Limit Just Intonation',
    offsetsByPc: { 0: 0, 1: 11.7, 2: 3.9, 3: 15.6, 4: -13.7, 5: -2.0, 6: -9.8, 7: 2.0, 8: 13.7, 9: -15.6, 10: -3.9, 11: -11.7 },
  },
  {
    id: 'meantone',
    label: '1/4-Meantone',
    fullName: '1/4-Comma Meantone',
    offsetsByPc: { 0: 0, 1: -24.0, 2: -6.8, 3: 10.3, 4: -13.7, 5: 3.4, 6: -20.5, 7: -3.4, 8: -27.4, 9: -10.3, 10: 6.8, 11: -17.1 },
  },
];

const LED_STEPS = [7, 6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6, -7] as const;
const LED_HALF_THRESHOLDS = [0, 0.7, 1.5, 2.6, 4.2, 7.0, 12.0, 22.0] as const;

function fmtCents(cents: number): string {
  const rounded = Math.round(cents * 10) / 10;
  const val = Object.is(rounded, -0) ? 0 : rounded;
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}¢`;
}

function centsToTargetHz(midi: number, offsetCents: number): number {
  return 440 * 2 ** ((midi - 69 + offsetCents / 100) / 12);
}

function centsToLedStep(cents: number): number {
  const abs = Math.abs(cents);
  let mag = 0;
  for (let i = 1; i < LED_HALF_THRESHOLDS.length; i += 1) {
    if (abs >= LED_HALF_THRESHOLDS[i]!) mag = i;
  }
  return cents < 0 ? -mag : mag;
}

export interface TunerMockController {
  readonly setInstrument: (inst: LandingInstrument) => void;
}

interface TunerMockOptions {
  readonly initialInstrument?: LandingInstrument;
}

/**
 * Interactive Polyphonic, Strobe & Multi-Temperament Tuner showcase mock.
 * Mounts static chrome, buttons, and `[data-i18n]` nodes ONCE so interactive updates
 * preserve keyboard focus and non-English translations across clicks and Enter presses.
 */
export function mountTunerMock(
  host: HTMLElement,
  options: TunerMockOptions = {},
): TunerMockController {
  let instrument: LandingInstrument = options.initialInstrument ?? 'guitar';
  let presetId: PresetId = instrument === 'bass' ? 'bass5' : 'bb7';
  let viewMode: TunerViewMode = 'poly';
  let tempId: TemperamentId = '12tet';
  let selectedStringIdx = 0;
  const lockedStrings = new Set<number>();
  let allLocked = false;

  const presetBtnsHtml = PRESETS.map(
    (p) =>
      `<button type="button" class="gmsc-pill" data-pt-preset="${p.id}" data-pt-inst="${p.instrument}" aria-pressed="false">${p.shortLabel}</button>`,
  ).join('');

  const tempBtnsHtml = TEMPERAMENTS.map(
    (t) =>
      `<button type="button" class="gmsc-pos-btn" data-pt-temp="${t.id}" aria-pressed="false">${t.label}</button>`,
  ).join('');

  host.innerHTML = `
    <div class="gm-stage" data-tuner-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('tuner')}
        <div class="gm-workspace gmpt-workspace">
          <header class="gmsc-page-head">
            <div>
              <span class="gmr-kicker gm-desktop-only" data-i18n="mock.tuner.kicker">Studio Tools · Polyphonic, Strobe &amp; Multi-Temperament</span>
              <div class="gmr-title" data-i18n="mock.tuner.title">Polyphonic Tuner</div>
            </div>
            <div class="gms-seg-group gm-desktop-only" aria-hidden="true">
              <span class="gms-seg-btn gms-seg-static" data-i18n="mock.scales.title">Scale Explorer</span>
              <span class="gms-seg-btn gms-seg-static" data-i18n="mock.tabs.metronome">Metronome</span>
              <span class="gms-seg-btn gms-seg-static is-active" data-i18n="mock.scales.tuner">Tuner</span>
            </div>
          </header>

          <div class="gmpt-card">
            <div class="gmpt-head">
              <div class="gmpt-head-info">
                <div class="gmpt-subtitle" data-pt-subtitle></div>
                <span class="gmpt-status-pill" data-pt-status></span>
              </div>
              <div class="gmpt-head-actions">
                <div class="gmsc-seg" role="group" aria-label="Tuning view">
                  <button type="button" class="gmsc-seg-btn" data-pt-view="poly" aria-pressed="false" data-i18n="mock.tuner.viewPoly">Polyphonic</button>
                  <button type="button" class="gmsc-seg-btn" data-pt-view="strobe" aria-pressed="false" data-i18n="mock.tuner.viewStrobe">Strobe ±0.1¢</button>
                  <button type="button" class="gmsc-seg-btn" data-pt-view="intonation" aria-pressed="false" data-i18n="mock.tuner.viewIntonation">12th-Fret Intonation</button>
                </div>
                <button type="button" class="gmpt-lock-btn" data-pt-lock-all aria-pressed="false"></button>
              </div>
            </div>

            <div class="gmpt-toolbar">
              <div class="gmsc-seg gmpt-strip" role="group" aria-label="String preset">${presetBtnsHtml}</div>
              <div class="gmpt-temp-group gmpt-strip" role="group" aria-label="Temperament">${tempBtnsHtml}</div>
            </div>

            <div class="gmpt-body" data-pt-body></div>

            <div class="gmpt-foot">
              <span class="gmpt-foot-chip" data-i18n="mock.tuner.hintStrings">4–12 strings · down to F#0 (23.1 Hz)</span>
              <span class="gmpt-foot-chip" data-i18n="mock.tuner.hintEngine">Rust DSP · Native + WASM AudioWorklet</span>
              <span class="gmpt-foot-chip" data-i18n="mock.tuner.hintSilent">Silent Tune · 8 ms ramp</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-tuner-stage]');
  if (stage) {
    attachProportionalStage(host, stage, 1140);
  }

  const subtitleEl = host.querySelector<HTMLElement>('[data-pt-subtitle]')!;
  const statusEl = host.querySelector<HTMLElement>('[data-pt-status]')!;
  const lockAllBtn = host.querySelector<HTMLButtonElement>('[data-pt-lock-all]')!;
  const bodyEl = host.querySelector<HTMLElement>('[data-pt-body]')!;
  const viewBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-pt-view]'));
  const presetBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-pt-preset]'));
  const tempBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-pt-temp]'));

  const getActivePreset = (): TunerPresetDef =>
    PRESETS.find((p) => p.id === presetId && p.instrument === instrument) ??
    PRESETS.find((p) => p.instrument === instrument) ??
    PRESETS[0]!;

  const getActiveTemp = (): TemperamentDef =>
    TEMPERAMENTS.find((t) => t.id === tempId) ?? TEMPERAMENTS[0]!;

  const getStringCents = (str: TunerStringDef, idx: number): number => {
    if (allLocked || lockedStrings.has(idx)) {
      return Number((((idx % 3) - 1) * 0.4).toFixed(1));
    }
    return str.strumCents;
  };

  const getTargetOffset = (str: TunerStringDef): number =>
    getActiveTemp().offsetsByPc[str.midi % 12] ?? 0;

  const renderPolyHtml = (preset: TunerPresetDef): string => {
    const cols = preset.strings
      .map((s, idx) => {
        const cents = getStringCents(s, idx);
        const abs = Math.abs(cents);
        const isLocked = abs <= 2.4;
        const step = centsToLedStep(cents);
        const offset = getTargetOffset(s);
        const stateCls = isLocked ? 'is-locked' : abs <= 4.5 ? 'is-near' : 'is-off';

        const segs = LED_STEPS.map((segStep) => {
          if (segStep === 0) {
            return `<span class="gmpt-seg-center ${stateCls}"></span>`;
          }
          const isLit =
            (segStep > 0 && step > 0 && segStep <= step) ||
            (segStep < 0 && step < 0 && segStep >= step);
          const dist = Math.abs(segStep - step);
          const tone = isLit
            ? Math.abs(segStep) <= 2
              ? 'lit-near'
              : 'lit-off'
            : dist === 1 && !isLocked
              ? 'dim-glow'
              : '';
          return `<span class="gmpt-seg${tone ? ` ${tone}` : ''}"></span>`;
        }).join('');

        return `
          <button
            type="button"
            class="gmpt-col ${stateCls}"
            data-pt-string="${idx}"
            aria-pressed="${isLocked ? 'true' : 'false'}"
          >
            <span class="gmpt-meter" aria-hidden="true">${segs}</span>
            <span class="gmpt-note">${s.pitch}</span>
            <span class="gmpt-cents">${fmtCents(cents)}</span>
            <span class="gmpt-str-meta">${s.label}${offset !== 0 ? ` · ${fmtCents(offset)}` : ''}</span>
          </button>
        `;
      })
      .join('');

    return `<div class="gmpt-poly-grid" style="--cols:${preset.strings.length};grid-template-columns:repeat(${preset.strings.length},minmax(0,1fr))">${cols}</div>`;
  };

  const renderStrobeHtml = (preset: TunerPresetDef): string => {
    const safeIdx = Math.min(selectedStringIdx, preset.strings.length - 1);
    const active = preset.strings[safeIdx] ?? preset.strings[0]!;
    const cents = getStringCents(active, safeIdx);
    const offset = getTargetOffset(active);
    const targetHz = centsToTargetHz(active.midi, offset);
    const measuredHz = targetHz * 2 ** (cents / 1200);
    const isLocked = Math.abs(cents) <= 2.4;
    const shift1 = Math.max(-44, Math.min(44, cents * 4.5));
    const shift2 = Math.max(-44, Math.min(44, cents * 8.2));
    const pills = preset.strings
      .map(
        (s, idx) =>
          `<button type="button" class="gmpt-str-pill${idx === safeIdx ? ' is-active' : ''}" data-pt-focus="${idx}" aria-pressed="${idx === safeIdx ? 'true' : 'false'}">${s.label}</button>`,
      )
      .join('');

    return `
      <div class="gmpt-strobe-panel">
        <div class="gmpt-strobe-top">
          <div class="gmpt-strobe-readout">
            <span class="gmpt-strobe-note ${isLocked ? 'is-locked' : 'is-off'}">${active.label}</span>
            <div>
              <div class="gmpt-strobe-cents">${fmtCents(cents)}</div>
              <div class="gmpt-strobe-hz">${measuredHz.toFixed(2)} Hz → ${targetHz.toFixed(2)} Hz${offset !== 0 ? ` (${fmtCents(offset)})` : ''}</div>
            </div>
          </div>
          <div class="gmpt-focus-strip" role="group" aria-label="Target string">${pills}</div>
        </div>
        <div class="gmpt-strobe-track">
          <span class="gmpt-strobe-lbl">${resolveMockText('mock.tuner.bandFund', '1:1 Fundamental')}</span>
          <div class="gmpt-strobe-window" aria-hidden="true">
            <span class="gmpt-strobe-pattern${isLocked ? ' is-locked' : ''}" style="transform:translate3d(${shift1.toFixed(1)}%,0,0)"></span>
            <span class="gmpt-strobe-center"></span>
          </div>
        </div>
        <div class="gmpt-strobe-track">
          <span class="gmpt-strobe-lbl">${resolveMockText('mock.tuner.bandOct', '2:1 Octave')}</span>
          <div class="gmpt-strobe-window" aria-hidden="true">
            <span class="gmpt-strobe-pattern gmpt-strobe-pattern-fast${isLocked ? ' is-locked' : ''}" style="transform:translate3d(${shift2.toFixed(1)}%,0,0)"></span>
            <span class="gmpt-strobe-center"></span>
          </div>
        </div>
      </div>
    `;
  };

  const renderIntonationHtml = (preset: TunerPresetDef): string => {
    const lblOpen = resolveMockText('mock.tuner.colOpen', 'Open ¢');
    const lblTwelfth = resolveMockText('mock.tuner.colTwelfth', '12th ¢');
    const lblDelta = resolveMockText('mock.tuner.colDelta', 'Δ¢');
    const lblGuide = resolveMockText('mock.tuner.colGuide', 'Intonation');
    const lblOk = resolveMockText('mock.tuner.guideOk', 'Intonated');
    const lblLengthen = resolveMockText('mock.tuner.guideLengthen', 'Lengthen saddle');
    const lblShorten = resolveMockText('mock.tuner.guideShorten', 'Shorten saddle');

    const rows = preset.strings
      .map((s) => {
        const delta = s.twelfthCents - s.openCents;
        const ok = Math.abs(delta) <= 2.5;
        const badgeCls = ok ? 'is-ok' : 'is-warn';
        const guide = ok ? lblOk : delta > 0 ? lblLengthen : lblShorten;
        return `
          <tr>
            <td class="gmpt-td-str">${s.label}</td>
            <td class="gmpt-td-num">${fmtCents(s.openCents)}</td>
            <td class="gmpt-td-num">${fmtCents(s.twelfthCents)}</td>
            <td class="gmpt-td-num">${fmtCents(delta)}</td>
            <td><span class="gmpt-guide-badge ${badgeCls}">${guide}</span></td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="gmpt-table-wrap">
        <table class="gmpt-table">
          <thead>
            <tr>
              <th>${resolveMockText('mock.tuner.colString', 'String')}</th>
              <th>${lblOpen}</th>
              <th>${lblTwelfth}</th>
              <th>${lblDelta}</th>
              <th>${lblGuide}</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  };

  const syncInPlace = (): void => {
    const preset = getActivePreset();
    const temp = getActiveTemp();
    const readings = preset.strings.map((s, idx) => getStringCents(s, idx));
    const worstIdx = readings.reduce(
      (best, val, idx) => (Math.abs(val) > Math.abs(readings[best]!) ? idx : best),
      0,
    );
    const worstVal = readings[worstIdx] ?? 0;
    const avgAbs = readings.reduce((acc, v) => acc + Math.abs(v), 0) / readings.length;
    const isConsensusInTune = Math.abs(worstVal) <= 2.4;

    subtitleEl.textContent = `${preset.name} · ${temp.fullName} · A4 = 440 Hz`;

    statusEl.classList.toggle('is-ok', isConsensusInTune);
    statusEl.classList.toggle('is-warn', !isConsensusInTune);
    if (isConsensusInTune) {
      const tpl = resolveMockText('mock.tuner.statusInTune', 'All strings in tune (±{avg}¢)');
      statusEl.textContent = tpl.replace('{avg}', avgAbs.toFixed(1));
    } else {
      const worstStr = preset.strings[worstIdx]!;
      const tpl = resolveMockText('mock.tuner.statusTune', 'Tune {note} ({cents})');
      statusEl.textContent = tpl
        .replace('{note}', worstStr.label)
        .replace('{cents}', fmtCents(worstVal));
    }

    lockAllBtn.textContent = isConsensusInTune
      ? resolveMockText('mock.tuner.btnStrum', 'Simulate Strum')
      : resolveMockText('mock.tuner.btnLock', 'Lock In Tune');
    lockAllBtn.classList.toggle('is-active', isConsensusInTune);
    lockAllBtn.setAttribute('aria-pressed', String(isConsensusInTune));

    viewBtns.forEach((btn) => {
      const active = btn.dataset.ptView === viewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    presetBtns.forEach((btn) => {
      const isInstMatch = btn.dataset.ptInst === instrument;
      btn.hidden = !isInstMatch;
      const active = btn.dataset.ptPreset === preset.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    tempBtns.forEach((btn) => {
      const active = btn.dataset.ptTemp === temp.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const activeEl = document.activeElement as HTMLElement | null;
    const focusAttr =
      activeEl && bodyEl.contains(activeEl)
        ? activeEl.dataset.ptString !== undefined
          ? ['data-pt-string', activeEl.dataset.ptString]
          : activeEl.dataset.ptFocus !== undefined
            ? ['data-pt-focus', activeEl.dataset.ptFocus]
            : null
        : null;

    if (viewMode === 'poly') {
      bodyEl.innerHTML = renderPolyHtml(preset);
    } else if (viewMode === 'strobe') {
      bodyEl.innerHTML = renderStrobeHtml(preset);
    } else {
      bodyEl.innerHTML = renderIntonationHtml(preset);
    }

    if (focusAttr) {
      bodyEl.querySelector<HTMLButtonElement>(`button[${focusAttr[0]}="${focusAttr[1]}"]`)?.focus();
    }
  };

  host.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!target) return;

    if (target.dataset.ptView) {
      viewMode = target.dataset.ptView as TunerViewMode;
      syncInPlace();
      return;
    }
    if (target.dataset.ptPreset) {
      presetId = target.dataset.ptPreset as PresetId;
      selectedStringIdx = 0;
      lockedStrings.clear();
      allLocked = false;
      syncInPlace();
      return;
    }
    if (target.dataset.ptTemp) {
      tempId = target.dataset.ptTemp as TemperamentId;
      syncInPlace();
      return;
    }
    if ('ptLockAll' in target.dataset) {
      allLocked = !allLocked;
      if (!allLocked) lockedStrings.clear();
      syncInPlace();
      return;
    }
    if (target.dataset.ptString !== undefined) {
      const idx = Number(target.dataset.ptString);
      if (lockedStrings.has(idx)) {
        lockedStrings.delete(idx);
        allLocked = false;
      } else {
        lockedStrings.add(idx);
      }
      syncInPlace();
      return;
    }
    if (target.dataset.ptFocus !== undefined) {
      selectedStringIdx = Number(target.dataset.ptFocus);
      syncInPlace();
    }
  });

  subscribeMockLocale(() => {
    syncInPlace();
  });

  syncInPlace();

  return {
    setInstrument(next: LandingInstrument) {
      if (instrument === next) return;
      instrument = next;
      presetId = next === 'bass' ? 'bass5' : 'bb7';
      selectedStringIdx = 0;
      lockedStrings.clear();
      allLocked = false;
      syncInPlace();
    },
  };
}
