/**
 * Tier 0: Lossless MusicXML (.musicxml / .xml) guitar & bass tablature parser.
 * Zero external dependencies — parses standard `<score-partwise>` multi-part tuning (4–8 strings),
 * tempo, sections, measures, beats, `<technical><string>` + `<fret>`, ties, hammer-ons, pull-offs, bends, slides.
 */
import type { InstrumentFamily } from '../../domain/modes/types';
import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type StructuredBarNoteInput,
  type TabBar,
  type TabTrackRole,
} from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  inferTuningInstrument,
  normalizeGuitarTuning,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';

export interface ImportedTabTrack {
  readonly id: string;
  readonly name: string;
  readonly role: TabTrackRole;
  readonly instrument: InstrumentFamily;
  readonly tuning: GuitarTuningConfig;
  readonly bars: TabBar[];
  readonly ascii: string;
}

export interface NativeTabParseOptions {
  readonly preferredInstrument?: InstrumentFamily;
}

export interface NativeTabParseResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm: number;
  readonly tuning: GuitarTuningConfig;
  readonly instrument: InstrumentFamily;
  readonly bars: TabBar[];
  readonly ascii: string;
  readonly format: 'musicxml' | 'guitarpro';
  readonly tracks: readonly ImportedTabTrack[];
}

/** Infers normalized track name, role, and instrument from raw track name and parsed tuning. */
export function inferImportedTrackMeta(
  rawName: string | undefined,
  tuning: GuitarTuningConfig,
  trackIndex: number,
): { name: string; role: TabTrackRole; instrument: InstrumentFamily } {
  const cleanedName = rawName?.trim() || '';
  const lowestMidi = tuning.midiNotes[tuning.midiNotes.length - 1] ?? 40;
  const inferredFromTuning = inferTuningInstrument(tuning);
  const nameLooksBass = /\bbass\b/i.test(cleanedName);
  const instrument: InstrumentFamily =
    inferredFromTuning === 'bass' || (nameLooksBass && tuning.stringCount <= 6 && lowestMidi <= 36)
      ? 'bass'
      : 'guitar';

  let role: TabTrackRole;
  if (instrument === 'bass') {
    role = 'bass';
  } else if (/\bsolo\b/i.test(cleanedName)) {
    role = 'solo';
  } else if (/\blead\b/i.test(cleanedName)) {
    role = 'lead';
  } else if (/\b(clean|acoustic|intro)\b/i.test(cleanedName)) {
    role = 'clean';
  } else {
    role = 'rhythm';
  }

  const fallbackName =
    instrument === 'bass'
      ? trackIndex === 0
        ? 'Bass'
        : `Bass ${trackIndex + 1}`
      : trackIndex === 0
        ? 'Guitar 1'
        : `Guitar ${trackIndex + 1}`;

  return {
    name: cleanedName || fallbackName,
    role,
    instrument,
  };
}

/** Picks the best primary track index for the active instrument without dropping sibling tracks. */
export function selectPreferredTrackIndex(
  tracks: readonly ImportedTabTrack[],
  preferredInstrument?: InstrumentFamily,
): number {
  if (tracks.length <= 1) return 0;
  if (preferredInstrument) {
    const exactWithBars = tracks.findIndex(
      (t) => t.instrument === preferredInstrument && t.bars.length > 0,
    );
    if (exactWithBars >= 0) return exactWithBars;
    const exactAny = tracks.findIndex((t) => t.instrument === preferredInstrument);
    if (exactAny >= 0) return exactAny;
  }
  const firstWithBars = tracks.findIndex((t) => t.bars.length > 0);
  return firstWithBars >= 0 ? firstWithBars : 0;
}

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function firstTagText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return m ? decodeXmlEntities(m[1]!.trim()) : undefined;
}

function allTagBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(m[0]);
  return out;
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => XML_ENTITIES[name] ?? `&${name};`);
}

function parseTuningFromAttributes(xml: string): GuitarTuningConfig | null {
  // Scope to the first <staff-details> containing <staff-tuning> so repeated attributes across measures never double-count strings.
  const detailsScope =
    allTagBlocks(xml, 'staff-details').find((blk) => /<staff-tuning\b/i.test(blk)) ?? xml;
  const tuningBlocks = allTagBlocks(detailsScope, 'staff-tuning');
  if (tuningBlocks.length < 4 || tuningBlocks.length > 8) {
    return null;
  }

  const byLine: Array<{ line: number; midi: number }> = [];
  for (const blk of tuningBlocks) {
    const lineM = /line=["'](\d+)["']/i.exec(blk);
    const step = firstTagText(blk, 'tuning-step')?.toUpperCase();
    const octave = Number(firstTagText(blk, 'tuning-octave') ?? '4');
    const alter = Number(firstTagText(blk, 'tuning-alter') ?? '0');
    if (!step || !(step in STEP_TO_SEMITONE)) continue;
    const midi = (octave + 1) * 12 + STEP_TO_SEMITONE[step]! + alter;
    byLine.push({ line: lineM ? Number(lineM[1]) : byLine.length + 1, midi });
  }
  if (byLine.length < 4 || byLine.length > 8) return null;
  // MusicXML staff-tuning line=1 is lowest string, line=N is highest string -> sort descending to high-to-low
  byLine.sort((a, b) => b.line - a.line);
  const count = byLine.length as GuitarStringCount;
  return normalizeGuitarTuning({
    stringCount: count,
    presetId: 'custom',
    midiNotes: byLine.map((s) => s.midi),
  });
}

function parsePartNames(xmlText: string): Map<string, string> {
  const names = new Map<string, string>();
  const scoreParts = allTagBlocks(xmlText, 'score-part');
  for (const sp of scoreParts) {
    const idM = /id=["']([^"']+)["']/i.exec(sp);
    const partName = firstTagText(sp, 'part-name');
    if (idM && partName) {
      names.set(idM[1]!, partName);
    }
  }
  return names;
}

function parseMusicXmlPart(
  partXml: string,
  partId: string,
  partName: string | undefined,
  partIndex: number,
  fallbackBpm: number,
): { track: ImportedTabTrack; initialBpm?: number } | null {
  const parsedTuning = parseTuningFromAttributes(partXml);
  const hasFret = /<fret>/i.test(partXml);
  if (!hasFret && !parsedTuning) return null;

  const tuning = parsedTuning ?? DEFAULT_GUITAR_TUNING_CONFIG;
  const measures = allTagBlocks(partXml, 'measure');
  if (measures.length === 0) return null;

  let divisions = 4;
  let currentBeats = 4;
  let currentBeatType: 4 | 8 = 4;
  let initialBpm: number | undefined;
  const structured: StructuredBarInput[] = [];

  for (let mIdx = 0; mIdx < measures.length; mIdx++) {
    const mXml = measures[mIdx]!;
    const divStr = firstTagText(mXml, 'divisions');
    if (divStr && Number(divStr) > 0) divisions = Number(divStr);

    const beatsStr = firstTagText(mXml, 'beats');
    if (beatsStr && Number(beatsStr) >= 1 && Number(beatsStr) <= 12) {
      currentBeats = Number(beatsStr);
    }
    const beatTypeStr = firstTagText(mXml, 'beat-type');
    if (beatTypeStr) currentBeatType = beatTypeStr === '8' ? 8 : 4;

    let barBpm: number | undefined;
    const tempoAttr = /<sound[^>]*tempo=["']([\d.]+)["']/i.exec(mXml);
    const perMin = firstTagText(mXml, 'per-minute');
    const parsedTempo = tempoAttr
      ? Math.round(Number(tempoAttr[1]))
      : perMin
        ? Math.round(Number(perMin))
        : undefined;
    if (parsedTempo && parsedTempo >= 40 && parsedTempo <= 260) {
      if (initialBpm === undefined) {
        initialBpm = parsedTempo;
      }
      barBpm = parsedTempo;
    }

    const section = firstTagText(mXml, 'rehearsal') ?? firstTagText(mXml, 'words');
    const divisionsPerBeat = divisions * 4 / currentBeatType;
    const totalDivsInBar = Math.max(1, currentBeats * divisionsPerBeat);

    const rawEvents: Array<{
      divPos: number;
      divDur: number;
      s: number;
      f: number;
      tied: boolean;
      k?: string;
    }> = [];
    const rawRests: Array<{ divPos: number; divDur: number }> = [];

    let cursorDiv = 0;
    let lastNonChordPos = 0;
    let primaryVoice: string | null = null;
    const timelineRe = /<(note|backup|forward)(?=[\s/>])[\s\S]*?<\/\1>/gi;
    let entryMatch: RegExpExecArray | null;
    while ((entryMatch = timelineRe.exec(mXml)) !== null) {
      const tag = entryMatch[1]!.toLowerCase();
      const block = entryMatch[0];
      if (tag === 'backup') {
        const backDur = Number(firstTagText(block, 'duration'));
        if (Number.isFinite(backDur) && backDur > 0) {
          cursorDiv = Math.max(0, cursorDiv - backDur);
        }
        continue;
      }
      if (tag === 'forward') {
        const fwdDur = Number(firstTagText(block, 'duration'));
        if (Number.isFinite(fwdDur) && fwdDur > 0) {
          cursorDiv += fwdDur;
        }
        continue;
      }

      const nXml = block;
      const voice = firstTagText(nXml, 'voice')?.trim() || null;
      if (primaryVoice === null && voice !== null) {
        primaryVoice = voice;
      }
      const isChord = /<chord\s*\/?>/i.test(nXml);
      const restTag = /<rest(?=[\s/>])[^>]*>/i.exec(nXml)?.[0];
      const isMeasureRest = restTag !== undefined && /\bmeasure\s*=\s*["']yes["']/i.test(restTag);
      const fallbackDuration = isMeasureRest ? totalDivsInBar : divisions;
      const parsedDuration = Number(firstTagText(nXml, 'duration'));
      const durVal = Number.isFinite(parsedDuration) ? Math.max(1, parsedDuration) : fallbackDuration;
      const pos = isChord ? lastNonChordPos : cursorDiv;
      if (!isChord) {
        lastNonChordPos = cursorDiv;
        cursorDiv += durVal;
      }
      if (restTag) {
        const isPrimaryVoice = primaryVoice === null || voice === null || voice === primaryVoice;
        if (isPrimaryVoice && pos < totalDivsInBar) {
          rawRests.push({ divPos: pos, divDur: Math.min(durVal, totalDivsInBar - pos) });
        }
        continue;
      }

      const strVal = firstTagText(nXml, 'string');
      const fretVal = firstTagText(nXml, 'fret');
      if (strVal === undefined || fretVal === undefined) continue;
      const s = Number(strVal);
      const f = Number(fretVal);
      if (!Number.isFinite(s) || !Number.isFinite(f) || s < 1 || s > tuning.stringCount || f < 0 || f > 24) {
        continue;
      }

      const tied = /<tie[^>]*type=["']stop["']/i.test(nXml) || /<tied[^>]*type=["']stop["']/i.test(nXml);
      let k: string | undefined;
      if (/<hammer-on\b/i.test(nXml)) k = 'h';
      else if (/<pull-off\b/i.test(nXml)) k = 'p';
      else if (/<bend\b/i.test(nXml)) k = 'b';
      else if (/<slide\b/i.test(nXml)) k = 's';
      else if (/<vibrato\b|<wavy-line\b/i.test(nXml)) k = 'v';
      else if (/<mute\b|P\.M\./i.test(nXml)) k = 'pm';

      rawEvents.push({ divPos: pos, divDur: durVal, s, f, tied, k });
    }

    const hasFineSubdiv = [...rawEvents, ...rawRests].some(
      ({ divPos, divDur }) => (divPos * 2) % divisionsPerBeat !== 0 || (divDur * 2) % divisionsPerBeat !== 0,
    );
    const stepsPerBeat = hasFineSubdiv ? 4 : 2;
    const steps = currentBeats * stepsPerBeat;
    const toGridTiming = ({ divPos, divDur }: { divPos: number; divDur: number }) => {
      const t = Math.max(0, Math.min(steps - 1, Math.round((divPos / totalDivsInBar) * steps)));
      const d = Math.max(1, Math.min(steps - t, Math.round((divDur / totalDivsInBar) * steps)));
      return { t, d };
    };
    const notes: StructuredBarNoteInput[] = rawEvents.map((e) => ({
      s: e.s,
      f: e.f,
      ...toGridTiming(e),
      ...(e.k ? { k: e.k } : {}),
      ...(e.tied ? { tie: true } : {}),
    }));

    structured.push({
      barNumber: mIdx + 1,
      beats: currentBeats,
      beatType: currentBeatType,
      steps,
      notes,
      ...(rawRests.length > 0 ? { rests: rawRests.map(toGridTiming) } : {}),
      ...(section && section.length <= 28 ? { section } : {}),
      ...(barBpm ? { bpm: barBpm } : mIdx === 0 && fallbackBpm !== 120 ? { bpm: fallbackBpm } : {}),
    });
  }

  const bars = structuredBarsToTabBars(structured, tuning, { preserveLeadingRests: true });
  const meta = inferImportedTrackMeta(partName, tuning, partIndex);
  return {
    initialBpm,
    track: {
      id: partId || `part-${partIndex + 1}`,
      name: meta.name,
      role: meta.role,
      instrument: meta.instrument,
      tuning,
      bars,
      ascii: barsToAsciiTab(bars, tuning),
    },
  };
}

/** Parses a MusicXML `.musicxml` or `.xml` document into lossless playable 4–8 string `TabBar[]` across all fretted parts. */
export function parseMusicXmlTab(
  xmlText: string,
  options?: NativeTabParseOptions,
): NativeTabParseResult {
  const title = firstTagText(xmlText, 'work-title') ?? firstTagText(xmlText, 'movement-title');
  const artist = firstTagText(xmlText, 'creator');
  const partNames = parsePartNames(xmlText);
  const rawParts = allTagBlocks(xmlText, 'part');
  const candidateParts = rawParts.length > 0 ? rawParts : [xmlText];

  let scoreBpm = 120;
  let foundScoreBpm = false;
  const importedTracks: ImportedTabTrack[] = [];

  for (let i = 0; i < candidateParts.length; i++) {
    const partXml = candidateParts[i]!;
    const idM = /<part[^>]*id=["']([^"']+)["']/i.exec(partXml);
    const partId = idM?.[1] ?? `P${i + 1}`;
    const partName = partNames.get(partId);
    const parsed = parseMusicXmlPart(partXml, partId, partName, importedTracks.length, scoreBpm);
    if (!parsed) continue;
    if (!foundScoreBpm && parsed.initialBpm !== undefined) {
      scoreBpm = parsed.initialBpm;
      foundScoreBpm = true;
    }
    importedTracks.push(parsed.track);
  }

  if (importedTracks.length === 0) {
    // Fallback: parse first part even if it has no explicit <fret> or <staff-tuning> tags
    const firstPart = candidateParts[0]!;
    const measures = allTagBlocks(firstPart, 'measure');
    if (measures.length === 0) {
      throw new Error('No <measure> elements found in MusicXML file.');
    }
    const fallbackBars = structuredBarsToTabBars(
      measures.map((_, idx) => ({ barNumber: idx + 1, beats: 4, steps: 8, notes: [] })),
      DEFAULT_GUITAR_TUNING_CONFIG,
      { preserveLeadingRests: true },
    );
    importedTracks.push({
      id: 'P1',
      name: partNames.get('P1') || 'Guitar 1',
      role: 'rhythm',
      instrument: 'guitar',
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      bars: fallbackBars,
      ascii: barsToAsciiTab(fallbackBars, DEFAULT_GUITAR_TUNING_CONFIG),
    });
  }

  const primaryIdx = selectPreferredTrackIndex(importedTracks, options?.preferredInstrument);
  const primary = importedTracks[primaryIdx] ?? importedTracks[0]!;

  return {
    title,
    artist,
    bpm: scoreBpm,
    tuning: primary.tuning,
    instrument: primary.instrument,
    bars: primary.bars,
    ascii: primary.ascii,
    format: 'musicxml',
    tracks: importedTracks,
  };
}
