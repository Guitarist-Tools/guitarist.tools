/**
 * Tier 0: Native Guitar Pro (.gp / .gpx GPIF XML ZIP archive + .gp3/.gp4/.gp5 binary) parser.
 * Zero external dependencies — extracts `Content/score.gpif` from modern `.gp` ZIP files via
 * native `DecompressionStream('deflate-raw')` (zero npm packages) and parses lossless guitar tabs.
 */
import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type StructuredBarNoteInput,
} from '../../domain/tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  normalizeGuitarTuning,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  inferImportedTrackMeta,
  selectPreferredTrackIndex,
  type ImportedTabTrack,
  type NativeTabParseOptions,
  type NativeTabParseResult,
} from './musicXmlParser';
import { extractGpifFromGpx } from './gpxDecompressor';

function firstTag(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return m ? m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : undefined;
}

function allTagMatches(xml: string, tag: string): Array<{ attrs: string; body: string }> {
  // Never match self-closing tags like `<Rhythm ref="0" />`
  const re = new RegExp(`<${tag}(\\s[^>]*[^/])?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out: Array<{ attrs: string; body: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push({ attrs: m[1] ?? '', body: m[2] ?? '' });
  }
  return out;
}

function getAttr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`${name}=["']([^"']*)["']`, 'i').exec(attrs);
  return m ? m[1] : undefined;
}

const MAX_GP_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([new Uint8Array(compressed)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_GP_DECOMPRESSED_BYTES) {
          await reader.cancel();
          throw new Error('Guitar Pro archive exceeds maximum allowed uncompressed size.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  throw new Error('DecompressionStream is unavailable in this runtime.');
}

/** Extracts a named entry (e.g. `Content/score.gpif`) from a ZIP buffer with zero dependencies. */
export async function extractFileFromZip(
  zipBytes: Uint8Array,
  targetPathSuffix: string,
): Promise<Uint8Array | null> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const lowerTarget = targetPathSuffix.toLowerCase();

  // Scan End-of-Central-Directory (EOCD) signature 0x06054b50 from end of buffer
  let eocdOff = -1;
  const minOff = Math.max(0, zipBytes.length - 65558);
  for (let i = zipBytes.length - 22; i >= minOff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) return null;

  const cdEntries = view.getUint16(eocdOff + 10, true);
  let cdOff = view.getUint32(eocdOff + 16, true);

  for (let i = 0; i < cdEntries && cdOff + 46 <= zipBytes.length; i++) {
    if (view.getUint32(cdOff, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOff + 10, true);
    const compSize = view.getUint32(cdOff + 20, true);
    const nameLen = view.getUint16(cdOff + 28, true);
    const extraLen = view.getUint16(cdOff + 30, true);
    const commentLen = view.getUint16(cdOff + 32, true);
    const localHeaderOff = view.getUint32(cdOff + 42, true);
    const name = decoder.decode(zipBytes.subarray(cdOff + 46, cdOff + 46 + nameLen));
    cdOff += 46 + nameLen + extraLen + commentLen;

    if (!name.toLowerCase().endsWith(lowerTarget)) continue;
    if (localHeaderOff + 30 > zipBytes.length) return null;
    const lNameLen = view.getUint16(localHeaderOff + 26, true);
    const lExtraLen = view.getUint16(localHeaderOff + 28, true);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const slice = zipBytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) return slice;
    if (method === 8) return inflateRawBytes(slice);
    throw new Error(`Unsupported ZIP compression method ${method} in Guitar Pro archive.`);
  }
  return null;
}

const RHYTHM_SIXTEENTHS: Record<string, number> = {
  Whole: 16,
  Half: 8,
  Quarter: 4,
  Eighth: 2,
  '16th': 1,
  '32nd': 0.5,
};

interface GpifTrackSpec {
  readonly id: string;
  readonly trackIdx: number;
  readonly rawName?: string;
  readonly tuning: GuitarTuningConfig;
}

/** Parses Guitar Pro 7/8 `score.gpif` XML into lossless 4–8 string `TabBar[]` across all fretted tracks. */
export function parseGpifXml(
  gpifXml: string,
  options?: NativeTabParseOptions,
): NativeTabParseResult {
  const title = firstTag(gpifXml, 'Title') || undefined;
  const artist = firstTag(gpifXml, 'Artist') || firstTag(gpifXml, 'Subtitle') || undefined;

  // Collect every fretted track (4–8 string guitar or bass) preserving its bar slot index.
  // Pick the <Tracks> catalog containing <Track> children so <MasterTrack><Tracks>0 1</Tracks> never shadows it.
  const tracksSection =
    allTagMatches(gpifXml, 'Tracks').find((blk) => /<Track\b/i.test(blk.body))?.body ?? gpifXml;
  const trackBlocks = allTagMatches(tracksSection, 'Track');
  const frettedTracks: GpifTrackSpec[] = [];

  for (let ti = 0; ti < trackBlocks.length; ti++) {
    const block = trackBlocks[ti]!;
    const pitchesStr = firstTag(block.body, 'Pitches');
    if (!pitchesStr) continue;
    const nums = pitchesStr
      .split(/\s+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 20 && n <= 90);
    if (nums.length >= 4 && nums.length <= 8) {
      // GPIF Pitches are low-to-high -> reverse to high-to-low
      const tuning = normalizeGuitarTuning({
        stringCount: nums.length as GuitarStringCount,
        presetId: 'custom',
        midiNotes: [...nums].reverse(),
      });
      frettedTracks.push({
        id: getAttr(block.attrs, 'id') ?? `gp-trk-${ti}`,
        trackIdx: ti,
        rawName: firstTag(block.body, 'Name') || undefined,
        tuning,
      });
    }
  }

  if (frettedTracks.length === 0) {
    frettedTracks.push({
      id: 'gp-trk-0',
      trackIdx: 0,
      rawName: trackBlocks[0] ? firstTag(trackBlocks[0].body, 'Name') || undefined : undefined,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
    });
  }

  // Parse Tempo automations
  let initialBpm = 120;
  const tempoByBar = new Map<number, number>();
  const autoSection = firstTag(gpifXml, 'MasterTrack') ?? '';
  for (const auto of allTagMatches(autoSection, 'Automation')) {
    if (firstTag(auto.body, 'Type') !== 'Tempo') continue;
    const valStr = firstTag(auto.body, 'Value') ?? '';
    const bpm = Math.round(Number(valStr.split(/\s+/)[0] ?? '120'));
    const barIdx = Number(firstTag(auto.body, 'Bar') ?? '0');
    if (bpm >= 40 && bpm <= 260) {
      if (barIdx === 0) initialBpm = bpm;
      tempoByBar.set(barIdx, bpm);
    }
  }

  // Build lookup tables for Rhythms (including tuplets), Notes (raw gpStr), Beats, Voices, Bars
  const rhythmMap = new Map<string, number>();
  for (const r of allTagMatches(gpifXml, 'Rhythm')) {
    const id = getAttr(r.attrs, 'id');
    const noteVal = firstTag(r.body, 'NoteValue') ?? 'Eighth';
    let sixteenths = RHYTHM_SIXTEENTHS[noteVal] ?? 2;
    if (/<AugmentationDot\b/i.test(r.body)) sixteenths *= 1.5;
    const tupletM = /<PrimaryTuplet\b([^>]*)/i.exec(r.body);
    if (tupletM) {
      const num = Number(getAttr(tupletM[1]!, 'num') ?? '0');
      const den = Number(getAttr(tupletM[1]!, 'den') ?? '0');
      if (num > 0 && den > 0) sixteenths *= den / num;
    }
    if (id) rhythmMap.set(id, sixteenths);
  }

  const rawNoteMap = new Map<string, { gpStr: number; f: number; tied: boolean; k?: string }>();
  for (const n of allTagMatches(gpifXml, 'Note')) {
    const id = getAttr(n.attrs, 'id');
    if (!id) continue;
    let gpStr: number | undefined;
    let fret: number | undefined;
    let isPm = false;
    let tech: string | undefined;
    for (const prop of allTagMatches(n.body, 'Property')) {
      const pname = getAttr(prop.attrs, 'name');
      if (pname === 'String') gpStr = Number(firstTag(prop.body, 'String'));
      else if (pname === 'Fret') fret = Number(firstTag(prop.body, 'Fret'));
      else if (pname === 'PalmMuted' && /<Enable\s*\/?>/i.test(prop.body)) isPm = true;
      else if (pname === 'HopoOrigin' && /<Enable\s*\/?>/i.test(prop.body)) tech = 'h';
      else if (pname === 'Bended' && /<Enable\s*\/?>/i.test(prop.body)) tech = 'b';
      else if (pname === 'Slide') tech = 's';
    }
    if (gpStr === undefined || fret === undefined || fret < 0 || fret > 24) continue;
    const tied = /<Tie[^>]*destination=["']true["']/i.test(n.body);
    if (!tech && /<Vibrato>/i.test(n.body)) tech = 'v';
    if (!tech && isPm) tech = 'pm';
    rawNoteMap.set(id, { gpStr, f: fret, tied, k: tech });
  }

  const beatMap = new Map<string, { sixteenths: number; noteIds: string[]; isPm: boolean }>();
  for (const bt of allTagMatches(gpifXml, 'Beat')) {
    const id = getAttr(bt.attrs, 'id');
    if (!id) continue;
    const rRefM = /<Rhythm[^>]*ref=["']([^"']+)["']/i.exec(bt.body);
    const sixteenths = (rRefM && rhythmMap.get(rRefM[1]!)) || 2;
    const notesStr = firstTag(bt.body, 'Notes') ?? '';
    const noteIds = notesStr.split(/\s+/).filter(Boolean);
    const isPm = /<PalmMute\s*\/?>/i.test(bt.body);
    beatMap.set(id, { sixteenths, noteIds, isPm });
  }

  const voiceMap = new Map<string, string[]>();
  for (const v of allTagMatches(gpifXml, 'Voice')) {
    const id = getAttr(v.attrs, 'id');
    if (id) voiceMap.set(id, (firstTag(v.body, 'Beats') ?? '').split(/\s+/).filter(Boolean));
  }

  const barMap = new Map<string, string[]>();
  for (const b of allTagMatches(gpifXml, 'Bar')) {
    const id = getAttr(b.attrs, 'id');
    if (id) barMap.set(id, (firstTag(b.body, 'Voices') ?? '').split(/\s+/).filter(Boolean));
  }

  const masterBars = allTagMatches(gpifXml, 'MasterBar');
  if (masterBars.length === 0) {
    throw new Error('No <MasterBar> entries found in Guitar Pro GPIF XML.');
  }

  const importedTracks: ImportedTabTrack[] = frettedTracks.map((spec, idx) => {
    const structured: StructuredBarInput[] = [];
    let curBeats = 4;
    const stringCount = spec.tuning.stringCount;

    for (let mIdx = 0; mIdx < masterBars.length; mIdx++) {
      const mb = masterBars[mIdx]!.body;
      const timeStr = firstTag(mb, 'Time');
      if (timeStr && timeStr.includes('/')) {
        const num = Number(timeStr.split('/')[0]);
        if (num >= 2 && num <= 12) curBeats = num;
      }
      const sectionBlock = firstTag(mb, 'Section');
      const section = sectionBlock ? firstTag(sectionBlock, 'Text') || undefined : undefined;
      const barIds = (firstTag(mb, 'Bars') ?? '').split(/\s+/).filter(Boolean);
      const barId = barIds[spec.trackIdx] ?? (frettedTracks.length === 1 ? barIds[0] : undefined);
      const voiceIds = (barId ? barMap.get(barId) ?? [] : []).filter((vid) => vid !== '-1');
      const events: Array<{
        pos16: number;
        dur16: number;
        notes: Array<{ s: number; f: number; tied: boolean; k?: string }>;
        isPm: boolean;
      }> = [];
      let needs16 = false;
      let needs32 = false;
      for (const vid of voiceIds) {
        const beatIds = voiceMap.get(vid) ?? [];
        let pos16 = 0;
        for (const bid of beatIds) {
          const beat = beatMap.get(bid);
          if (!beat) continue;
          if (beat.sixteenths < 1 || pos16 % 1 !== 0) needs32 = true;
          else if (beat.sixteenths < 2 || pos16 % 2 !== 0) needs16 = true;
          const beatNotes = beat.noteIds
            .map((nid) => rawNoteMap.get(nid))
            .filter((x): x is NonNullable<typeof x> => Boolean(x))
            .map((rawNote) => ({
              // GPIF string 0 = lowest string -> convert to 1-based high-to-low using THIS track's stringCount
              s: Math.max(1, Math.min(stringCount, stringCount - rawNote.gpStr)),
              f: rawNote.f,
              tied: rawNote.tied,
              k: rawNote.k,
            }));
          if (beatNotes.length > 0) {
            events.push({ pos16, dur16: beat.sixteenths, notes: beatNotes, isPm: beat.isPm });
          }
          pos16 += beat.sixteenths;
        }
      }

      const total16 = Math.max(4, curBeats * 4);
      const hasTuplets = events.some((ev) => Math.abs(ev.dur16 * 4 - Math.round(ev.dur16 * 4)) > 1e-3);
      const stepsPerBeat = hasTuplets ? 12 : needs32 ? 8 : needs16 ? 4 : 2;
      const steps = Math.min(64, curBeats * stepsPerBeat);
      const notesOut: StructuredBarNoteInput[] = [];
      const seenKeys = new Set<string>();
      for (let ei = 0; ei < events.length; ei++) {
        const ev = events[ei]!;
        const t = Math.max(0, Math.min(steps - 1, Math.round((ev.pos16 / total16) * steps)));
        const d = Math.max(1, Math.min(steps - t, Math.round((ev.dur16 / total16) * steps)));
        for (const nt of ev.notes) {
          const dedupKey = `${t}:${nt.s}:${nt.f}`;
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);
          let k = nt.k ?? (ev.isPm && !nt.tied ? 'pm' : undefined);
          // Distinguish pull-off vs hammer-on by comparing against next note on the same string
          if (k === 'h') {
            const nextEv = events.slice(ei + 1).find((e2) => e2.notes.some((n2) => n2.s === nt.s));
            const nextNote = nextEv?.notes.find((n2) => n2.s === nt.s);
            if (nextNote && nextNote.f < nt.f) k = 'p';
          }
          notesOut.push({
            s: nt.s,
            f: nt.f,
            t,
            d,
            ...(k ? { k } : {}),
            ...(nt.tied ? { tie: true } : {}),
          });
        }
      }

      const barBpm = tempoByBar.get(mIdx);
      structured.push({
        barNumber: mIdx + 1,
        beats: curBeats,
        steps,
        notes: notesOut,
        ...(section ? { section } : {}),
        ...(barBpm ? { bpm: barBpm } : {}),
      });
    }

    const bars = structuredBarsToTabBars(structured, spec.tuning, { preserveLeadingRests: true });
    const meta = inferImportedTrackMeta(spec.rawName, spec.tuning, idx);
    return {
      id: spec.id,
      name: meta.name,
      role: meta.role,
      instrument: meta.instrument,
      tuning: spec.tuning,
      bars,
      ascii: barsToAsciiTab(bars, spec.tuning),
    };
  });

  const primaryIdx = selectPreferredTrackIndex(importedTracks, options?.preferredInstrument);
  const primary = importedTracks[primaryIdx] ?? importedTracks[0]!;

  return {
    title,
    artist,
    bpm: initialBpm,
    tuning: primary.tuning,
    instrument: primary.instrument,
    bars: primary.bars,
    ascii: primary.ascii,
    format: 'guitarpro',
    tracks: importedTracks,
  };
}

/** Parses a Guitar Pro `.gp` (GP7/8 ZIP), `.gpx` (GP6 BCFZ/BCFS), or raw GPIF XML file. */
export async function parseGuitarProFile(
  fileBytes: Uint8Array,
  options?: NativeTabParseOptions,
): Promise<NativeTabParseResult> {
  // Check Guitar Pro 6 (.gpx) BCFZ/BCFS container
  const gpxXml = extractGpifFromGpx(fileBytes);
  if (gpxXml) {
    return parseGpifXml(gpxXml, options);
  }

  // Check for ZIP magic "PK\x03\x04" (Guitar Pro 7/8 .gp files)
  if (fileBytes.length >= 4 && fileBytes[0] === 0x50 && fileBytes[1] === 0x4b) {
    const gpifBytes = await extractFileFromZip(fileBytes, 'score.gpif');
    if (!gpifBytes) {
      throw new Error('Guitar Pro archive does not contain Content/score.gpif.');
    }
    const xml = new TextDecoder('utf-8').decode(gpifBytes);
    return parseGpifXml(xml, options);
  }

  // Raw XML fallback (unpacked score.gpif)
  const head = new TextDecoder('utf-8').decode(fileBytes.subarray(0, Math.min(128, fileBytes.length)));
  if (head.includes('<GPIF') || head.includes('<?xml')) {
    return parseGpifXml(new TextDecoder('utf-8').decode(fileBytes), options);
  }

  throw new Error(
    'Legacy binary .gp3/.gp4/.gp5 container detected. Please export as Guitar Pro (.gp/.gpx), MusicXML (.musicxml), or PDF.',
  );
}
