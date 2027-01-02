import {
  CHORD_QUALITIES,
  formatChordNote,
  formatChordSymbol,
  formatFretTab,
  getChordQuality,
  type ChordLayer,
  type ChordQualityId,
  type ChordSpec,
  type Fret,
} from './chordCatalog';
import { colorVariants, colorVariantsForMelody } from './chordColors';
import {
  findChordVoicings,
  followNotesCost,
  handPosition,
} from './chordVoicings';
import type { AccidentalStyle } from './exercisePrefs';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import { NUM_FRETS } from './music';
import { gripPitches, voiceMotion } from './sequenceVoicings';
import type { TabCursor } from './tabBuilder';
import { detectChordNameFromNotes } from './tabGp8Ops';
import type { TabBar, TabColumn, TabNote } from './tabModel';
import { hasIndependentVoices } from './transcriptionScore';
import type { GuitarTuningConfig } from './tuning';
import { getVoicingGroup } from './vSystem';
import {
  identifyVoicingFamilies,
  type VoicingFamily,
  type VoicingFamilyKind,
} from './voicingFamily';

const NOTE_LETTER_TO_PC: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function normalizeQualityToken(raw: string): string {
  return raw
    .trim()
    .replaceAll('♯', '#')
    .replaceAll('♭', 'b')
    .replaceAll('−', '-')
    .replaceAll('–', '-')
    .replaceAll('△', 'Δ')
    .replace(/[()]/g, '')
    .replace(/\s+/g, '');
}

const QUALITY_ENTRIES: readonly { readonly token: string; readonly id: ChordQualityId }[] = (() => {
  const map = new Map<string, ChordQualityId>();
  const register = (alias: string, id: ChordQualityId) => {
    const key = normalizeQualityToken(alias);
    if (!map.has(key)) map.set(key, id);
  };
  for (const q of CHORD_QUALITIES) {
    register(q.symbol, q.id);
    register(q.id, q.id);
  }
  // Common real-book and chord-sheet aliases.
  register('', 'major');
  register('maj', 'major');
  register('M', 'major');
  register('min', 'minor');
  register('-', 'minor');
  register('M7', 'maj7');
  register('Δ', 'maj7');
  register('Δ7', 'maj7');
  register('Maj7', 'maj7');
  register('M9', 'maj9');
  register('Δ9', 'maj9');
  register('M13', 'maj13');
  register('Δ13', 'maj13');
  register('min7', 'm7');
  register('-7', 'm7');
  register('min9', 'm9');
  register('-9', 'm9');
  register('min11', 'm11');
  register('-11', 'm11');
  register('min13', 'm13');
  register('-13', 'm13');
  register('min6', 'm6');
  register('-6', 'm6');
  register('min6/9', 'm69');
  register('m6/9', 'm69');
  register('6/9', '69');
  register('ø', 'm7b5');
  register('ø7', 'm7b5');
  register('min7b5', 'm7b5');
  register('-7b5', 'm7b5');
  register('°', 'dim');
  register('°7', 'dim7');
  register('o', 'dim');
  register('o7', 'dim7');
  register('aug', 'aug');
  register('+', 'aug');
  register('sus', 'sus4');
  register('mΔ7', 'mMaj7');
  register('mM7', 'mMaj7');
  register('minMaj7', 'mMaj7');
  register('-maj7', 'mMaj7');
  register('mmaj7', 'mMaj7');
  register('mΔ9', 'mMaj9');
  register('mM9', 'mMaj9');
  register('mmaj9', 'mMaj9');
  register('maj7+5', 'maj7#5');
  register('7+5', '7#5');
  register('7-5', '7b5');
  register('7-9', '7b9');
  register('7+9', '7#9');
  register('7alt', '7alt');
  register('alt', '7alt');
  register('7sus', '7sus4');
  register('4ths', 'quartal');

  return [...map.entries()]
    .map(([token, id]) => ({ token, id }))
    .sort((a, b) => b.token.length - a.token.length);
})();

function parsePitchClassPrefix(text: string): { pc: number; rest: string } | null {
  const trimmed = text.trim();
  const match = /^([A-Ga-g])([#♯b♭]?)(.*)$/.exec(trimmed);
  if (!match) return null;
  const letter = match[1]!.toUpperCase();
  const basePc = NOTE_LETTER_TO_PC[letter];
  if (basePc === undefined) return null;
  const acc = match[2];
  const delta = acc === '#' || acc === '♯' ? 1 : acc === 'b' || acc === '♭' ? -1 : 0;
  return { pc: (basePc + delta + 12) % 12, rest: match[3] ?? '' };
}

function parseExactPitchClass(text: string): number | null {
  const parsed = parsePitchClassPrefix(text);
  if (!parsed || parsed.rest.trim() !== '') return null;
  return parsed.pc;
}

function parseChordLayer(text: string): ChordLayer | null {
  const parsed = parsePitchClassPrefix(text);
  if (!parsed) return null;
  const rawQuality = parsed.rest.trim();
  if (rawQuality === '') return { rootPc: parsed.pc, quality: 'major' };
  const normalized = normalizeQualityToken(rawQuality);
  // Exact match (case-sensitive first to keep M7 != m7, then case-insensitive fallback).
  const exact = QUALITY_ENTRIES.find((entry) => entry.token === normalized);
  if (exact) return { rootPc: parsed.pc, quality: exact.id };
  const lower = normalized.toLowerCase();
  // Avoid accidentally treating lowercase 'm' as major; only lowercase non-ambiguous tokens.
  const ci = QUALITY_ENTRIES.find((entry) => {
    const entryLower = entry.token.toLowerCase();
    return entryLower === lower && !(entry.token === 'M' && normalized === 'm');
  });
  return ci ? { rootPc: parsed.pc, quality: ci.id } : null;
}

function applySlashBass(spec: ChordSpec, bassPc: number): ChordSpec {
  const bassLayer = spec.lower ?? spec;
  const intervals = getChordQuality(bassLayer.quality).intervals;
  const degree = (bassPc - bassLayer.rootPc + 12) % 12;
  const inversion = intervals.findIndex((iv) => iv % 12 === degree);
  if (inversion >= 0) {
    return { ...spec, inversion, bassPc: undefined };
  }
  return { ...spec, inversion: 0, bassPc };
}

/**
 * Parses a chord symbol (root + quality + optional `/bass` or `X over Y` polychord)
 * against `CHORD_QUALITIES`. Returns `null` when the text is not a recognized chord.
 */
export function parseChordNameToSpec(name: string): ChordSpec | null {
  const trimmed = name.trim();
  if (!trimmed || /^(n\.?c\.?|—|-)$/i.test(trimmed)) return null;

  // Polychord syntax: "Upper over Lower" (optional "/bass" on lower layer).
  const overMatch = /^(.+?)\s+over\s+(.+)$/i.exec(trimmed);
  if (overMatch) {
    const upper = parseChordLayer(overMatch[1]!);
    if (!upper) return null;
    const lowerPart = overMatch[2]!.trim();
    const slashIdx = lowerPart.lastIndexOf('/');
    let lowerText = lowerPart;
    let bassPc: number | null = null;
    if (slashIdx > 0) {
      const candidateBass = parseExactPitchClass(lowerPart.slice(slashIdx + 1));
      if (candidateBass !== null) {
        lowerText = lowerPart.slice(0, slashIdx);
        bassPc = candidateBass;
      }
    }
    const lower = parseChordLayer(lowerText);
    if (!lower) return null;
    const baseSpec: ChordSpec = {
      rootPc: upper.rootPc,
      quality: upper.quality,
      lower,
      inversion: 0,
      spacing: 'any',
    };
    return bassPc !== null ? applySlashBass(baseSpec, bassPc) : baseSpec;
  }

  // Standard chord with optional "/bass" (careful not to split "6/9" qualities).
  let body = trimmed;
  let bassPc: number | null = null;
  const slashIdx = trimmed.lastIndexOf('/');
  if (slashIdx > 0) {
    const candidateBass = parseExactPitchClass(trimmed.slice(slashIdx + 1));
    if (candidateBass !== null) {
      body = trimmed.slice(0, slashIdx);
      bassPc = candidateBass;
    }
  }
  const layer = parseChordLayer(body);
  if (!layer) return null;
  const baseSpec: ChordSpec = {
    rootPc: layer.rootPc,
    quality: layer.quality,
    inversion: 0,
    spacing: 'any',
  };
  return bassPc !== null ? applySlashBass(baseSpec, bassPc) : baseSpec;
}

export interface RevoiceContext {
  readonly spec: ChordSpec;
  readonly source: 'chordSpec' | 'chordName' | 'detected';
  readonly currentFrets: Fret[];
  readonly currentPitches: number[];
  readonly topMidi: number | null;
  readonly prevChordFrets: Fret[] | null;
  readonly nextChordFrets: Fret[] | null;
  readonly followNotes: number[];
  readonly isTwoVoice: boolean;
}

export interface RevoiceOptions {
  readonly pinMelody?: boolean;
  readonly rootless?: boolean;
  readonly allowExtensions?: boolean;
  readonly voicingFamily?: VoicingFamilyKind;
  readonly limit?: number;
}

export interface RevoiceCandidate {
  readonly key: string;
  readonly spec: ChordSpec;
  readonly symbol: string;
  readonly frets: Fret[];
  readonly tab: string;
  readonly pitches: number[];
  readonly bassNote: string;
  readonly topNote: string;
  readonly families: VoicingFamily[];
  readonly vGroup: number | null;
  readonly motionScore: number;
  readonly isCurrent: boolean;
}

function findColumnAtStep(bar: TabBar | undefined, stepInBar: number): TabColumn | undefined {
  if (!bar) return undefined;
  const direct = bar.columns[stepInBar];
  if (direct && direct.stepInBar === stepInBar) return direct;
  return bar.columns.find((col) => col.stepInBar === stepInBar);
}

/**
 * Lightweight O(1) eligibility check matching `extractRevoiceContext` without
 * scanning neighboring bars or allocating chord contexts while the popover is closed.
 */
export function hasRevoiceTarget(bar: TabBar | null | undefined, stepInBar: number): boolean {
  const safeBar = bar ?? undefined;
  const col = findColumnAtStep(safeBar, stepInBar);
  if (!safeBar || !col) return false;
  if (col.chordSpec) return true;
  if (col.chordName && parseChordNameToSpec(col.chordName)) return true;
  const detected = detectChordNameFromNotes(col.notes);
  return Boolean(detected && parseChordNameToSpec(detected));
}

function sortedColumns(bar: TabBar): TabColumn[] {
  let monotonic = true;
  let prevStep = -Infinity;
  for (let i = 0; i < bar.columns.length; i += 1) {
    const col = bar.columns[i];
    if (!col || col.stepInBar < prevStep) {
      monotonic = false;
      break;
    }
    prevStep = col.stepInBar;
  }
  if (monotonic) return bar.columns;
  return bar.columns.filter((col): col is TabColumn => Boolean(col)).sort((a, b) => a.stepInBar - b.stepInBar);
}

function notesToFrets(notes: readonly TabNote[], stringCount: number): Fret[] {
  const frets = Array<Fret>(stringCount).fill(null);
  for (const note of notes) {
    if (note.dead) continue;
    if (note.stringIndex >= 0 && note.stringIndex < stringCount) {
      frets[note.stringIndex] = note.fret;
    }
  }
  return frets;
}

function isChordColumn(col: TabColumn): boolean {
  if (col.chordSpec) return true;
  let nonDead = 0;
  for (const note of col.notes) {
    if (!note.dead) {
      nonDead += 1;
      if (nonDead >= 2) return true;
    }
  }
  return false;
}

function hasTwoVoiceTexture(bar: TabBar, col: TabColumn): boolean {
  const nonDead = col.notes.filter((n) => !n.dead);
  if (nonDead.some((n) => n.voice === 1 || n.voice === 2)) return true;
  const durations = new Set(nonDead.map((n) => n.durationSteps ?? 2));
  if (durations.size > 1) return true;
  return hasIndependentVoices(bar);
}

const MAX_FOLLOW_NOTES = 8;

/**
 * Extracts harmonic and voice-leading context at `cursor` across the surrounding bars.
 * Returns `null` if the cursor column has no resolvable chord spec, symbol, or detected chord.
 */
export function extractRevoiceContext(
  bars: readonly TabBar[],
  cursor: TabCursor,
  tuning: GuitarTuningConfig,
): RevoiceContext | null {
  const bar = bars[cursor.barIndex];
  const col = findColumnAtStep(bar, cursor.stepInBar);
  if (!bar || !col) return null;

  let spec: ChordSpec | null = null;
  let source: RevoiceContext['source'] = 'chordSpec';
  if (col.chordSpec) {
    spec = col.chordSpec;
    source = 'chordSpec';
  } else if (col.chordName) {
    const parsed = parseChordNameToSpec(col.chordName);
    if (parsed) {
      spec = parsed;
      source = 'chordName';
    }
  }
  if (!spec) {
    const detected = detectChordNameFromNotes(col.notes);
    if (detected) {
      const parsed = parseChordNameToSpec(detected);
      if (parsed) {
        spec = parsed;
        source = 'detected';
      }
    }
  }
  if (!spec) return null;

  const currentFrets = notesToFrets(col.notes, tuning.stringCount);
  const nonDead = col.notes.filter((n) => !n.dead);
  const currentPitches = nonDead.map((n) => n.midiNote).sort((a, b) => a - b);
  const topMidi = currentPitches.length > 0 ? currentPitches.at(-1)! : null;

  let prevChordFrets: Fret[] | null = null;
  for (let b = cursor.barIndex; b >= 0 && !prevChordFrets; b -= 1) {
    const cols = sortedColumns(bars[b]!);
    for (let i = cols.length - 1; i >= 0; i -= 1) {
      const c = cols[i]!;
      if (b === cursor.barIndex && c.stepInBar >= cursor.stepInBar) continue;
      if (isChordColumn(c)) {
        prevChordFrets = notesToFrets(c.notes, tuning.stringCount);
        break;
      }
    }
  }

  let nextChordFrets: Fret[] | null = null;
  const followNotes: number[] = [];
  for (let b = cursor.barIndex; b < bars.length && !nextChordFrets; b += 1) {
    const cols = sortedColumns(bars[b]!);
    for (const c of cols) {
      if (b === cursor.barIndex && c.stepInBar <= cursor.stepInBar) continue;
      if (isChordColumn(c)) {
        nextChordFrets = notesToFrets(c.notes, tuning.stringCount);
        break;
      }
      if (followNotes.length < MAX_FOLLOW_NOTES) {
        const pitched = c.notes.filter((n) => !n.dead);
        if (pitched.length === 1) {
          followNotes.push(pitched[0]!.midiNote);
        }
      }
    }
  }

  return {
    spec,
    source,
    currentFrets,
    currentPitches,
    topMidi,
    prevChordFrets,
    nextChordFrets,
    followNotes,
    isTwoVoice: hasTwoVoiceTexture(bar, col),
  };
}

function expandCandidateSpecs(
  spec: ChordSpec,
  topMidi: number | null,
  pinMelody: boolean,
  rootless: boolean,
  allowExtensions: boolean,
  voicingFamily?: VoicingFamilyKind,
): ChordSpec[] {
  const rootMode = rootless ? 'rootless' : 'include';
  const baseSpec: ChordSpec = !rootless && spec.rootless
    ? { ...spec, rootless: undefined, inversion: 0 }
    : spec;

  // Polychords and explicit slash-bass chords preserve their harmonic structure.
  if (baseSpec.lower || baseSpec.bassPc !== undefined) {
    if (voicingFamily && baseSpec.lower) return [];
    return rootless ? [] : [baseSpec];
  }

  if (voicingFamily === 'shell' && rootless) return [];

  let colorSpecs: ChordSpec[];
  if (allowExtensions) {
    colorSpecs = pinMelody && topMidi !== null
      ? colorVariantsForMelody(baseSpec, topMidi, rootMode, true)
      : colorVariants(baseSpec, rootMode, true);
  } else if (rootless) {
    colorSpecs = colorVariants(baseSpec, 'rootless', false);
  } else {
    colorSpecs = [baseSpec];
  }

  const out: ChordSpec[] = [];
  const seen = new Set<string>();
  for (const variant of colorSpecs) {
    if (voicingFamily === 'shell' && variant.rootless) continue;
    const intervals = getChordQuality(variant.quality).intervals;
    const maxInversion = voicingFamily === 'shell' ? 1 : intervals.length;
    for (let inversion = 0; inversion < maxInversion; inversion += 1) {
      if (variant.rootless && inversion === 0) continue;
      const inverted: ChordSpec = { ...variant, inversion };
      const sig = `${inverted.rootPc}:${inverted.quality}:${inverted.rootless ? 1 : 0}:${inverted.inversion}:${inverted.spacing}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(inverted);
    }
  }
  return out;
}

/**
 * Generates and ranks playable revoicing candidates for `ctx` by neighboring voice-leading
 * motion, trailing melody reachability, and hand-position shift.
 */
export function rankRevoiceCandidates(
  ctx: RevoiceContext,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption = NUM_FRETS,
  handSpan?: HandSpanCalibration,
  opts: RevoiceOptions = {},
  accidentalStyle: AccidentalStyle = 'auto',
): RevoiceCandidate[] {
  const pinMelody = opts.pinMelody ?? (ctx.topMidi !== null);
  const rootless = Boolean(opts.rootless);
  const allowExtensions = Boolean(opts.allowExtensions);
  const limit = opts.limit ?? 24;
  if (limit <= 0) return [];

  const targetTopMidi = pinMelody && ctx.topMidi !== null ? ctx.topMidi : undefined;
  const followNotes = ctx.followNotes.length > 0 ? ctx.followNotes : undefined;
  const specs = expandCandidateSpecs(
    ctx.spec,
    ctx.topMidi,
    pinMelody,
    rootless,
    allowExtensions,
    opts.voicingFamily,
  );

  const prevPitches = ctx.prevChordFrets ? gripPitches(ctx.prevChordFrets, tuning) : null;
  const nextPitches = ctx.nextChordFrets ? gripPitches(ctx.nextChordFrets, tuning) : null;
  const hasCurrentFrets = ctx.currentFrets.some((f) => f !== null);
  const currentKey = ctx.currentFrets.join(',');
  const currentPos = hasCurrentFrets ? handPosition(ctx.currentFrets) : null;

  const perVariantLimit = Math.max(8, Math.min(20, limit));
  const byFrets = new Map<string, RevoiceCandidate>();

  for (const spec of specs) {
    const shapes = findChordVoicings(
      spec,
      tuning,
      perVariantLimit,
      fretCount,
      undefined,
      undefined,
      undefined,
      handSpan,
      {
        handSpan,
        topMidi: targetTopMidi,
        followNotes,
        voicingFamily: opts.voicingFamily,
      },
    );

    for (const shape of shapes) {
      const frets = [...shape.frets];
      const key = frets.join(',');
      const pitches = gripPitches(frets, tuning);
      if (pitches.length === 0) continue;

      const motionPrev = prevPitches?.length ? voiceMotion(prevPitches, pitches) : 0;
      const motionNext = nextPitches?.length ? voiceMotion(pitches, nextPitches) : 0;
      const followCost = followNotes
        ? followNotesCost(frets, followNotes, tuning, fretCount, handSpan)
        : 0;
      const handShift = currentPos !== null ? Math.abs(handPosition(frets) - currentPos) : 0;
      const rawScore = motionPrev + motionNext + (Number.isFinite(followCost) ? followCost : 100) + 0.25 * handShift;
      const motionScore = Math.round(rawScore * 100) / 100;

      const existing = byFrets.get(key);
      if (existing && existing.motionScore <= motionScore) continue;

      const families = identifyVoicingFamilies(spec, tuning, frets);
      const vGroup = getVoicingGroup(pitches);
      byFrets.set(key, {
        key,
        spec,
        symbol: formatChordSymbol(spec, accidentalStyle),
        frets,
        tab: formatFretTab(frets),
        pitches,
        bassNote: formatChordNote(pitches[0]!, accidentalStyle, spec.lower ?? spec),
        topNote: formatChordNote(pitches.at(-1)!, accidentalStyle, spec),
        families,
        vGroup,
        motionScore,
        isCurrent: key === currentKey,
      });
    }
  }

  return [...byFrets.values()]
    .sort((a, b) => a.motionScore - b.motionScore || handPosition(a.frets) - handPosition(b.frets) || a.key.localeCompare(b.key))
    .slice(0, limit);
}

/**
 * Selects a diverse non-current voicing candidate for the "Dice" action, cycling cleanly
 * through families, hand positions, and inversions without repeating until exhausted.
 */
export function pickDiceVoicing(
  candidates: readonly RevoiceCandidate[],
  currentFrets: readonly Fret[],
  recentKeys: readonly string[],
): RevoiceCandidate | null {
  const currentKey = currentFrets.join(',');
  const nonCurrent = candidates.filter((c) => !c.isCurrent && c.key !== currentKey);
  if (nonCurrent.length === 0) return null;

  const recentSet = new Set(recentKeys);
  const unseen = nonCurrent.filter((c) => !recentSet.has(c.key));
  const pool = unseen.length > 0 ? unseen : nonCurrent;

  const lastKey = recentKeys.at(-1);
  const reference =
    (lastKey ? candidates.find((c) => c.key === lastKey) : undefined)
    ?? candidates.find((c) => c.isCurrent || c.key === currentKey)
    ?? null;

  const refFamily = reference?.families[0]?.kind ?? null;
  const refPos = reference ? handPosition(reference.frets) : handPosition(currentFrets);
  const refBass = reference?.bassNote ?? null;

  let best = pool[0]!;
  let bestScore = -Infinity;
  for (const cand of pool) {
    const familyKind = cand.families[0]?.kind ?? null;
    const posDiff = Math.abs(handPosition(cand.frets) - refPos);
    const diffFamily = refFamily !== familyKind ? 3 : 0;
    const diffPosition = posDiff >= 2 ? 2 : posDiff >= 1 ? 0.5 : 0;
    const diffBass = refBass !== null && cand.bassNote !== refBass ? 1.5 : 0;
    // Prefer strong variety while nudging toward smoother voice leading on ties.
    const score = diffFamily + diffPosition + diffBass - cand.motionScore * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

function buildRevoicedMelodyNote(
  stringIndex: number,
  fret: number,
  midiNote: number,
  template: TabNote | undefined,
  wasTwoVoice: boolean,
  durationSteps: number,
): TabNote {
  const note: TabNote = {
    ...(template ? { ...template } : {}),
    stringIndex,
    fret,
    midiNote,
    durationSteps,
  };
  delete note.dead;
  delete note.tied;
  delete note.finger;
  if (template && (stringIndex !== template.stringIndex || fret !== template.fret)) {
    delete note.trillFret;
  }
  if (wasTwoVoice) {
    note.voice = 1;
  } else if (template?.voice !== undefined) {
    note.voice = template.voice;
  } else {
    delete note.voice;
  }
  return note;
}

function buildRevoicedAccompNote(
  stringIndex: number,
  fret: number,
  midiNote: number,
  template: TabNote | undefined,
  wasTwoVoice: boolean,
  durationSteps: number,
): TabNote {
  const note: TabNote = {
    stringIndex,
    fret,
    midiNote,
    durationSteps,
  };
  if (template?.letRing) note.letRing = true;
  if (wasTwoVoice) {
    note.voice = 2;
  } else if (template?.voice !== undefined) {
    note.voice = template.voice;
  }
  return note;
}

/**
 * Applies a revoiced grip to `cursor` while preserving melody voice/articulations,
 * accompaniment voice/duration, trimming overlapping neighbor durations, and updating
 * both `chordSpec` and `chordName`.
 */
export function applyRevoicedGrip(
  bars: readonly TabBar[],
  cursor: TabCursor,
  nextSpec: ChordSpec,
  nextFrets: readonly Fret[],
  tuning: GuitarTuningConfig,
  accidentalStyle: AccidentalStyle = 'auto',
): TabBar[] {
  const targetBar = bars[cursor.barIndex];
  const targetCol = findColumnAtStep(targetBar, cursor.stepInBar);
  if (!targetBar || !targetCol) return [...bars];

  const nonDead = targetCol.notes.filter((n) => !n.dead);
  const melodyTemplate = nonDead.reduce<TabNote | undefined>((best, note) => {
    if (!best) return note;
    if (note.midiNote > best.midiNote) return note;
    if (note.midiNote === best.midiNote && note.stringIndex < best.stringIndex) return note;
    return best;
  }, undefined);
  const accTemplate = nonDead.find((n) => n !== melodyTemplate) ?? melodyTemplate;

  const originalTopMidi = melodyTemplate?.midiNote ?? null;
  const distinctDurations = new Set(nonDead.map((n) => n.durationSteps ?? 2)).size > 1;
  const explicitVoices = nonDead.some((n) => n.voice === 1 || n.voice === 2);
  const wasTwoVoice = explicitVoices || distinctDurations || hasIndependentVoices(targetBar);

  const melodyDurRaw = melodyTemplate?.durationSteps ?? 2;
  const accDurRaw = accTemplate?.durationSteps ?? melodyDurRaw;

  const occupiedStrings = new Set<number>();
  const placed: { stringIndex: number; fret: number; midiNote: number }[] = [];
  for (let stringIndex = 0; stringIndex < Math.min(nextFrets.length, tuning.stringCount); stringIndex += 1) {
    const fret = nextFrets[stringIndex];
    if (fret === null || fret === undefined) continue;
    const midiNote = tuning.midiNotes[stringIndex]! + fret;
    occupiedStrings.add(stringIndex);
    placed.push({ stringIndex, fret, midiNote });
  }
  if (placed.length === 0) return [...bars];

  // Match the melody string by exact pinned pitch (preferring highest string on unison),
  // falling back to the highest sounding pitch in 2-voice textures so Voice 1 is never dropped or inverted.
  const highestPlaced = placed.reduce((best, entry) => {
    if (entry.midiNote > best.midiNote) return entry;
    if (entry.midiNote === best.midiNote && entry.stringIndex < best.stringIndex) return entry;
    return best;
  });
  const useExactTopMatch =
    originalTopMidi !== null && (!wasTwoVoice || originalTopMidi === highestPlaced.midiNote);
  const melodyPlacement = useExactTopMatch
    ? placed
      .filter((p) => p.midiNote === originalTopMidi)
      .sort((a, b) => a.stringIndex - b.stringIndex)[0]
    : wasTwoVoice
      ? highestPlaced
      : undefined;

  const maxStepEnd = Math.max(cursor.stepInBar + 1, targetBar.stepsPerBar);
  const nextEventOnString = new Map<number, number>();
  for (const col of targetBar.columns) {
    if (col.stepInBar <= cursor.stepInBar) continue;
    for (const note of col.notes) {
      if (!occupiedStrings.has(note.stringIndex)) continue;
      const prev = nextEventOnString.get(note.stringIndex);
      if (prev === undefined || col.stepInBar < prev) {
        nextEventOnString.set(note.stringIndex, col.stepInBar);
      }
    }
  }

  const capDuration = (stringIndex: number, raw: number): number => {
    const limitStep = Math.min(maxStepEnd, nextEventOnString.get(stringIndex) ?? maxStepEnd);
    return Math.max(1, Math.min(Math.max(1, raw), limitStep - cursor.stepInBar));
  };

  const newNotes: TabNote[] = placed.map((entry) => {
    if (melodyPlacement && entry.stringIndex === melodyPlacement.stringIndex) {
      return buildRevoicedMelodyNote(
        entry.stringIndex,
        entry.fret,
        entry.midiNote,
        melodyTemplate,
        wasTwoVoice,
        capDuration(entry.stringIndex, melodyDurRaw),
      );
    }
    return buildRevoicedAccompNote(
      entry.stringIndex,
      entry.fret,
      entry.midiNote,
      accTemplate,
      wasTwoVoice,
      capDuration(entry.stringIndex, accDurRaw),
    );
  });

  const updatedColumns: TabColumn[] = targetBar.columns.map((col) => {
    if (col.stepInBar === cursor.stepInBar) {
      return {
        ...col,
        notes: newNotes,
        restDurationSteps: undefined,
        chordSpec: nextSpec,
        chordName: formatChordSymbol(nextSpec, accidentalStyle),
      };
    }
    if (col.stepInBar < cursor.stepInBar && col.notes.length > 0) {
      let changed = false;
      const trimmedNotes = col.notes.map((note) => {
        if (!occupiedStrings.has(note.stringIndex)) return note;
        const dur = note.durationSteps ?? 1;
        if (col.stepInBar + dur > cursor.stepInBar) {
          changed = true;
          return { ...note, durationSteps: Math.max(1, cursor.stepInBar - col.stepInBar) };
        }
        return note;
      });
      return changed ? { ...col, notes: trimmedNotes } : col;
    }
    return col;
  });

  return bars.map((bar, idx) => (idx === cursor.barIndex ? { ...bar, columns: updatedColumns } : bar));
}
