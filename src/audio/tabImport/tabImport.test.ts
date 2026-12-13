import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { generateTabPdf } from '../../domain/pdf/tabPdfGenerator';
import { structuredBarsToTabBars } from '../../domain/tabModel';
import { extractFileFromBcfs } from './gpxDecompressor';
import { parseGpifXml, parseGuitarProFile } from './guitarProParser';
import { parsePdfTabLocally } from './localPdfTabEngine';
import { parseMusicXmlTab } from './musicXmlParser';
import {
  extractEmbeddedPdfSystems,
  extractPdfHeaderMeta,
  parseTuningLineFromText,
  rasterizePdfPagesToSystems,
} from './pdfXObjectExtractor';
import { extractVectorPdfTabs } from './vectorPdfTabExtractor';
import { isMultiBarRest } from './rasterTabGeometry';
import { classifyGlyphTensor, cropPatchToGlyphTensor } from './tinyGlyphCnn';
import {
  assignMonotonicSteps,
  attachBarArticulations,
  detectBarArticulations,
  expandTextItemToTokens,
  parseSingleFretToken,
  type RawVectorNote,
} from './vectorPdfArticulations';

function createStoredZip(entries: Array<{ name: string; content: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const local = new Uint8Array(30 + nameBytes.length + entry.content.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored (method 0)
    lv.setUint32(18, entry.content.length, true);
    lv.setUint32(22, entry.content.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(entry.content, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, entry.content.length, true);
    cv.setUint32(24, entry.content.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
  }

  const cdSize = cdParts.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = new Uint8Array(offset + cdSize + eocd.length);
  let cursor = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    total.set(p, cursor);
    cursor += p.length;
  }
  return total;
}

describe('Zero-Python Tiered Tab Importer (Tier 0 GP/MusicXML, Tier 1 Vector PDF, Tier 2 Tiny CNN)', () => {
  it('Tier 0: parses MusicXML with custom tuning, tempo, sections, chords, hammer-ons, and ties losslessly', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Iron Riff</work-title></work>
  <identification><creator type="composer">Test Band</creator></identification>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staff-details>
          <staff-tuning line="1"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <direction><direction-type><rehearsal>Intro</rehearsal></direction-type><sound tempo="152"/></direction>
      <note><duration>2</duration><notations><technical><string>6</string><fret>0</fret></technical></notations></note>
      <note><chord/><duration>2</duration><notations><technical><string>5</string><fret>0</fret></technical></notations></note>
      <note><duration>2</duration><notations><technical><string>4</string><fret>7</fret><hammer-on/></technical></notations></note>
      <note><duration>4</duration><tie type="stop"/><notations><technical><string>4</string><fret>7</fret></technical></notations></note>
    </measure>
  </part>
</score-partwise>`;

    const parsed = parseMusicXmlTab(xml);
    expect(parsed.title).toBe('Iron Riff');
    expect(parsed.artist).toBe('Test Band');
    expect(parsed.bpm).toBe(152);
    expect(parsed.tuning.midiNotes[5]).toBe(38); // Drop D low string D2 = MIDI 38
    expect(parsed.bars).toHaveLength(1);
    expect(parsed.bars[0]!.section).toBe('Intro');
    const allNotes = parsed.bars[0]!.columns.flatMap((c) => c.notes);
    expect(allNotes.map((n) => [n.stringIndex, n.fret])).toEqual([
      [5, 0],
      [4, 0],
      [3, 7],
      [3, 7],
    ]);
    expect(allNotes[2]!.technique).toBe('h');
    expect(allNotes[3]!.tied).toBe(true);
  });

  it('Tier 0: preserves MusicXML rests and their positions in the bar', () => {
    const xml = `<score-partwise version="4.0">
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
      <note><duration>2</duration><notations><technical><string>6</string><fret>4</fret></technical></notations></note>
      <note><rest/><duration>2</duration><type>eighth</type></note>
      <note><rest/><duration>2</duration><type>eighth</type></note>
      <note><rest/><duration>2</duration><type>eighth</type></note>
    </measure>
    <measure number="2">
      <attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes>
      <note><rest/><duration>2</duration><type>eighth</type></note>
      <note><duration>2</duration><notations><technical><string>6</string><fret>5</fret></technical></notations></note>
      <note><rest/><duration>8</duration><type>half</type></note>
    </measure>
    <measure number="3"><note><rest measure="yes"/></note></measure>
  </part>
</score-partwise>`;

    const [shortBar, compoundBar, silentBar] = parseMusicXmlTab(xml).bars;
    expect(shortBar?.columns[0]?.notes[0]).toMatchObject({ fret: 4, durationSteps: 1 });
    expect(shortBar?.columns.map((col) => col.restDurationSteps)).toEqual([undefined, 1, 1, 1]);
    expect(compoundBar).toMatchObject({ beats: 6, beatType: 8, stepsPerBar: 12 });
    expect(compoundBar?.columns[0]?.restDurationSteps).toBe(2);
    expect(compoundBar?.columns[2]?.notes[0]).toMatchObject({ fret: 5, durationSteps: 2 });
    expect(compoundBar?.columns[4]?.restDurationSteps).toBe(8);
    expect(silentBar).toMatchObject({ beats: 6, beatType: 8, stepsPerBar: 12 });
    expect(silentBar?.columns[0]?.restDurationSteps).toBe(12);
  });

  it('Tier 0: ignores secondary-voice rests after <backup> in multi-voice MusicXML', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
      </attributes>
      <note>
        <pitch><step>E</step><octave>4</octave></pitch>
        <duration>16</duration>
        <voice>1</voice>
        <notations><technical><string>1</string><fret>0</fret></technical></notations>
      </note>
      <backup><duration>16</duration></backup>
      <note><rest/><duration>16</duration><voice>2</voice></note>
    </measure>
  </part>
</score-partwise>`;

    const [bar] = parseMusicXmlTab(xml).bars;
    expect(bar).toBeDefined();
    expect(bar?.columns[0]?.notes[0]).toMatchObject({ fret: 0, durationSteps: bar!.stepsPerBar });
    expect(bar?.columns.every((col) => col.restDurationSteps === undefined)).toBe(true);
  });

  it('Tier 0: parses Guitar Pro (.gp) ZIP archive containing Content/score.gpif losslessly', async () => {
    const gpif = `<?xml version="1.0" encoding="utf-8"?>
<GPIF>
  <Score><Title>Gallop Study</Title><Artist>Maiden Lab</Artist></Score>
  <MasterTrack>
    <Automations>
      <Automation><Type>Tempo</Type><Bar>0</Bar><Value>160 2</Value></Automation>
    </Automations>
  </MasterTrack>
  <Tracks>
    <Track id="0"><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track>
  </Tracks>
  <MasterBars>
    <MasterBar><Time>4/4</Time><Section><Text>Main Riff</Text></Section><Bars>0</Bars></MasterBar>
  </MasterBars>
  <Bars><Bar id="0"><Voices>0</Voices></Bar></Bars>
  <Voices><Voice id="0"><Beats>0 1</Beats></Voice></Voices>
  <Beats>
    <Beat id="0"><Rhythm ref="0"/><Notes>0 1</Notes></Beat>
    <Beat id="1"><Rhythm ref="1"/><Notes>2</Notes></Beat>
  </Beats>
  <Notes>
    <Note id="0"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>0</Fret></Property><Property name="PalmMuted"><Enable/></Property></Properties></Note>
    <Note id="1"><Properties><Property name="String"><String>1</String></Property><Property name="Fret"><Fret>2</Fret></Property></Properties></Note>
    <Note id="2"><Tie destination="true"/><Properties><Property name="String"><String>1</String></Property><Property name="Fret"><Fret>2</Fret></Property></Properties></Note>
  </Notes>
  <Rhythms>
    <Rhythm id="0"><NoteValue>Eighth</NoteValue></Rhythm>
    <Rhythm id="1"><NoteValue>Quarter</NoteValue></Rhythm>
  </Rhythms>
</GPIF>`;

    const zipBytes = createStoredZip([
      { name: 'Content/score.gpif', content: new TextEncoder().encode(gpif) },
    ]);
    const parsed = await parseGuitarProFile(zipBytes);
    expect(parsed.title).toBe('Gallop Study');
    expect(parsed.artist).toBe('Maiden Lab');
    expect(parsed.bpm).toBe(160);
    expect(parsed.bars).toHaveLength(1);
    expect(parsed.bars[0]!.section).toBe('Main Riff');
    const notes = parsed.bars[0]!.columns.flatMap((c) => c.notes);
    expect(notes.some((n) => n.stringIndex === 5 && n.fret === 0 && n.technique === 'pm')).toBe(true);
    expect(notes.some((n) => n.stringIndex === 4 && n.fret === 2 && n.tied === true)).toBe(true);
  });

  it('Tier 1: extracts vector PDF tabs directly from generated guitarist.tools PDF with <50ms precision', async () => {
    const sourceBars = structuredBarsToTabBars([
      {
        barNumber: 1,
        section: 'Intro Riff',
        steps: 8,
        notes: [
          { s: 6, f: 0, t: 0, d: 2, k: 'pm' },
          { s: 5, f: 7, t: 2, d: 2 },
          { s: 4, f: 9, t: 4, d: 2 },
          { s: 3, f: 12, t: 6, d: 2 },
        ],
      },
      {
        barNumber: 2,
        steps: 8,
        notes: [
          { s: 6, f: 3, t: 0, d: 4 },
          { s: 5, f: 5, t: 0, d: 4 },
          { s: 5, f: 5, t: 4, d: 4, tie: true },
        ],
      },
    ]);

    const { bytes } = generateTabPdf({
      title: 'Vector Roundtrip',
      artist: 'Studio Test',
      bpm: 132,
      tracks: [{ name: 'Rhythm Guitar', role: 'rhythm', bpm: 132, bars: sourceBars }],
    });

    const extracted = await parsePdfTabLocally(bytes, 'Vector Roundtrip');
    expect(extracted).not.toBeNull();
    expect(extracted!.method).toBe('local-vector-pdf');
    expect(extracted!.bars).toHaveLength(2);
    const bar1Notes = extracted!.bars[0]!.columns.flatMap((c) => c.notes);
    expect(bar1Notes.map((n) => [n.stringIndex, n.fret])).toEqual([
      [5, 0],
      [4, 7],
      [3, 9],
      [2, 12],
    ]);
    const bar2Notes = extracted!.bars[1]!.columns.flatMap((c) => c.notes);
    expect(bar2Notes.some((n) => n.stringIndex === 4 && n.fret === 5 && n.tied === true)).toBe(true);
  });

  it('Tier 2: bundled 10 KB INT8 TinyTabGlyphNet classifies synthetic digit patches cleanly', () => {
    // Draw a crisp synthetic "0" ring (16x22)
    const w = 16;
    const h = 22;
    const patch = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - 7.5) / 6.0;
        const dy = (y - 10.5) / 9.0;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r >= 0.55 && r <= 1.05) patch[y * w + x] = 1.0;
      }
    }
    const pred = classifyGlyphTensor(cropPatchToGlyphTensor(patch, w, h));
    expect(pred.label).toBe('0');
    expect(pred.confidence).toBeGreaterThan(0.7);
  });

  it('Tier 2 metadata: parses non-standard tuning lines (Drop C, Eb Standard, 7-string) from PDF header text', () => {
    const dropC = parseTuningLineFromText('Whatever | Godsmack | Tuning: C G C F A D | 12/1/26');
    expect(dropC?.presetId).toBe('6-drop-c');
    expect(dropC?.midiNotes).toEqual([62, 57, 53, 48, 43, 36]);

    const eb = parseTuningLineFromText('Tuning: Eb Ab Db Gb Bb Eb');
    expect(eb?.presetId).toBe('6-eb-standard');
    expect(eb?.midiNotes).toEqual([63, 58, 54, 49, 44, 39]);

    const seven = parseTuningLineFromText('Tuning: B E A D G B E');
    expect(seven?.stringCount).toBe(7);
    expect(seven?.presetId).toBe('7-standard');
  });

  it('Tier 2 geometry: detects thick horizontal multi-bar rest bars without false positives on empty staves', () => {
    const w = 320;
    const h = 240;
    const gap = 28;
    const staffYs = [40, 68, 96, 124, 152, 180];
    const emptyGray = new Uint8Array(w * h).fill(255);
    expect(isMultiBarRest(emptyGray, w, h, staffYs, 20, 300, gap)).toBe(false);

    const restGray = new Uint8Array(w * h).fill(255);
    for (let y = 104; y < 116; y++) {
      for (let x = 70; x < 230; x++) restGray[y * w + x] = 0;
    }
    expect(isMultiBarRest(restGray, w, h, staffYs, 20, 300, gap)).toBe(true);
  });

  it('Tier 0: extracts score.gpif from Guitar Pro 6 (.gpx) BCFS sector container', () => {
    // Build a minimal 3-sector BCFS image: sector 0 header ("BCFS"), sector 1 file entry ("score.gpif"), sector 2 payload
    const xml = '<GPIF><Score><Title>GPX Test</Title></Score></GPIF>';
    const xmlBytes = new TextEncoder().encode(xml);
    const bcfs = new Uint8Array(4 + 3 * 0x1000);
    bcfs.set(new TextEncoder().encode('BCFS'), 0);
    const view = new DataView(bcfs.buffer);
    const sec1 = 4 + 0x1000;
    view.setUint32(sec1, 2, true); // file entry
    bcfs.set(new TextEncoder().encode('score.gpif'), sec1 + 4);
    view.setUint32(sec1 + 140, xmlBytes.length, true);
    view.setUint32(sec1 + 148, 2, true); // data in sector 2
    bcfs.set(xmlBytes, 4 + 2 * 0x1000);

    const extracted = extractFileFromBcfs(bcfs, 'score.gpif');
    expect(extracted).not.toBeNull();
    expect(new TextDecoder().decode(extracted!)).toBe(xml);
  });

  it('Tier 1 vector helpers: assignMonotonicSteps avoids right-edge collisions and expands fused/harmonic tokens', () => {
    expect(assignMonotonicSteps([13, 14, 15, 15, 15], 16)).toEqual([11, 12, 13, 14, 15]);
    expect(parseSingleFretToken('<12>')).toEqual({ fret: 12, tied: false, harmonic: true });
    expect(parseSingleFretToken('(<19>)')).toEqual({ fret: 19, tied: true, harmonic: true });

    const fused = expandTextItemToTokens('353', 100, 200, 18, 8);
    expect(fused.map((t) => t.str)).toEqual(['3', '5', '3']);
    const twoDigit = expandTextItemToTokens('15', 100, 200, 12, 8);
    expect(twoDigit.map((t) => t.str)).toEqual(['15']);
  });

  it('Tier 1 vector articulations: extracts bends, H/P, slides, vibrato, and x-bounded P.M. spans', () => {
    const tokens = [
      { str: 'Solo 1', x: 10, y: 120, w: 30, h: 10 },
      { str: 'full', x: 28, y: 112, w: 14, h: 7 },
      { str: 'P', x: 64, y: 112, w: 6, h: 7 },
      { str: '~', x: 96, y: 112, w: 16, h: 7 },
      { str: 'P.M.', x: 130, y: 50, w: 18, h: 7 },
    ];
    const lines = [
      { x0: 152, y0: 52.5, x1: 160, y1: 52.5 },
      { x0: 166, y0: 52.5, x1: 174, y1: 52.5 },
      { x0: 80, y0: 82, x1: 88, y1: 88 }, // diagonal slide
    ];
    const art = detectBarArticulations(tokens, lines, 100, 65, 10, 190, 7);
    expect(art.section).toBe('Solo 1');

    const notes: RawVectorNote[] = [
      { s: 3, f: 16, x: 34, y: 86, tied: false },
      { s: 3, f: 14, x: 62, y: 86, tied: false },
      { s: 3, f: 12, x: 78, y: 86, tied: false },
      { s: 3, f: 14, x: 102, y: 86, tied: false },
      { s: 5, f: 0, x: 155, y: 72, tied: false },
    ];
    attachBarArticulations(notes, art, 7);
    expect(notes.map((n) => n.technique)).toEqual(['b', 'p', 's', 'v', 'pm']);
  });

  it('Tier 0 GPIF: parses self-closing <Rhythm ref/> with <PrimaryTuplet> and distinguishes pull-offs', () => {
    const xml = `<GPIF><Score><Title>Tuplet Test</Title></Score><Tracks><Track id="0"><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track></Tracks><MasterBars><MasterBar><Time>3/4</Time><Bars>0</Bars></MasterBar></MasterBars><Bars><Bar id="0"><Voices>0</Voices></Bar></Bars><Voices><Voice id="0"><Beats>0 1 2</Beats></Voice></Voices><Beats><Beat id="0"><Rhythm ref="0" /><Notes>0</Notes></Beat><Beat id="1"><Rhythm ref="0" /><Notes>1</Notes></Beat><Beat id="2"><Rhythm ref="0" /><Notes>2</Notes></Beat></Beats><Notes><Note id="0"><Properties><Property name="String"><String>3</String></Property><Property name="Fret"><Fret>7</Fret></Property><Property name="HopoOrigin"><Enable/></Property></Properties></Note><Note id="1"><Properties><Property name="String"><String>3</String></Property><Property name="Fret"><Fret>5</Fret></Property></Properties></Note><Note id="2"><Properties><Property name="String"><String>3</String></Property><Property name="Fret"><Fret>7</Fret></Property></Properties></Note></Notes><Rhythms><Rhythm id="0"><NoteValue>16th</NoteValue><PrimaryTuplet num="3" den="2" /></Rhythm></Rhythms></GPIF>`;
    const parsed = parseGpifXml(xml);
    expect(parsed.bars).toHaveLength(1);
    const bar = parsed.bars[0]!;
    expect(bar.stepsPerBar).toBe(36);
    const allNotes = bar.columns.flatMap((c) => c.notes);
    expect(allNotes.map((n) => n.fret)).toEqual([7, 5, 7]);
    expect(allNotes[0]!.technique).toBe('p');
  });

  it('Tier 0 MusicXML: parses multi-track Guitar + 4-String Bass scores and honors preferredInstrument', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Dual Groove</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Rhythm Guitar</part-name></score-part>
    <score-part id="P2"><part-name>Electric Bass</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staff-details>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <direction><sound tempo="128"/></direction>
      <note><duration>4</duration><notations><technical><string>6</string><fret>0</fret></technical></notations></note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staff-details>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <note><duration>4</duration><notations><technical><string>4</string><fret>0</fret></technical></notations></note>
      <note><duration>4</duration><notations><technical><string>3</string><fret>3</fret></technical></notations></note>
    </measure>
  </part>
</score-partwise>`;

    const asGuitar = parseMusicXmlTab(xml, { preferredInstrument: 'guitar' });
    expect(asGuitar.tracks).toHaveLength(2);
    expect(asGuitar.instrument).toBe('guitar');
    expect(asGuitar.tuning.stringCount).toBe(6);

    const asBass = parseMusicXmlTab(xml, { preferredInstrument: 'bass' });
    expect(asBass.tracks).toHaveLength(2);
    expect(asBass.instrument).toBe('bass');
    expect(asBass.tuning.stringCount).toBe(4);
    expect(asBass.bpm).toBe(128);
    const bassNotes = asBass.bars[0]!.columns.flatMap((c) => c.notes);
    expect(bassNotes.map((n) => [n.stringIndex, n.fret, n.midiNote])).toEqual([
      [3, 0, 28],
      [2, 3, 36],
    ]);
  });

  it('Tier 0 GPIF: parses multi-track 6-String Guitar + 5-String Bass with per-track stringCount mapping', () => {
    const gpif = `<GPIF>
  <Score><Title>Five String Low End</Title></Score>
  <Tracks>
    <Track id="0"><Name>Lead Guitar</Name><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track>
    <Track id="1"><Name>5-String Bass</Name><Properties><Property name="Tuning"><Pitches>23 28 33 38 43</Pitches></Property></Properties></Track>
  </Tracks>
  <MasterBars>
    <MasterBar><Time>4/4</Time><Bars>0 1</Bars></MasterBar>
  </MasterBars>
  <Bars>
    <Bar id="0"><Voices>0</Voices></Bar>
    <Bar id="1"><Voices>1</Voices></Bar>
  </Bars>
  <Voices>
    <Voice id="0"><Beats>0</Beats></Voice>
    <Voice id="1"><Beats>1</Beats></Voice>
  </Voices>
  <Beats>
    <Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat>
    <Beat id="1"><Rhythm ref="0"/><Notes>1 2</Notes></Beat>
  </Beats>
  <Notes>
    <Note id="0"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>5</Fret></Property></Properties></Note>
    <Note id="1"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>0</Fret></Property></Properties></Note>
    <Note id="2"><Properties><Property name="String"><String>4</String></Property><Property name="Fret"><Fret>7</Fret></Property></Properties></Note>
  </Notes>
  <Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms>
</GPIF>`;

    const parsed = parseGpifXml(gpif, { preferredInstrument: 'bass' });
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.instrument).toBe('bass');
    expect(parsed.tuning.stringCount).toBe(5);
    expect(parsed.tuning.midiNotes).toEqual([43, 38, 33, 28, 23]);
    const bassNotes = parsed.bars[0]!.columns.flatMap((c) => c.notes);
    // String 0 in GPIF = lowest string (index 4 = B0 = 23); string 4 in GPIF = highest string (index 0 = G2 + 7 = 50)
    expect(bassNotes.map((n) => [n.stringIndex, n.fret, n.midiNote])).toEqual([
      [4, 0, 23],
      [0, 7, 50],
    ]);

    const guitarTrack = parsed.tracks.find((t) => t.instrument === 'guitar')!;
    expect(guitarTrack.tuning.stringCount).toBe(6);
    const gtrNotes = guitarTrack.bars[0]!.columns.flatMap((c) => c.notes);
    expect(gtrNotes.map((n) => [n.stringIndex, n.fret, n.midiNote])).toEqual([[5, 5, 45]]);
  });

  it('Tier 0 GP7/GP8 & MusicXML: ignores <MasterTrack><Tracks> ID list, preserves leading rest bars, and scopes repeated <staff-details>', () => {
    // Real GP7/GP8 files place <MasterTrack><Tracks>0 1</Tracks></MasterTrack> BEFORE <Tracks><Track ...>
    // and track 1 (Bass) rests in Bar 1 before entering in Bar 2.
    const gpif = `<GPIF>
  <Score><Title>Aligned Multi-Track</Title></Score>
  <MasterTrack>
    <Tracks>0 1</Tracks>
    <Automations><Automation><Type>Tempo</Type><Bar>0</Bar><Value>130 2</Value></Automation></Automations>
  </MasterTrack>
  <Tracks>
    <Track id="0"><Name>Rhythm Guitar</Name><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track>
    <Track id="1"><Name>Bass</Name><Properties><Property name="Tuning"><Pitches>28 33 38 43</Pitches></Property></Properties></Track>
  </Tracks>
  <MasterBars>
    <MasterBar><Time>4/4</Time><Bars>0 1</Bars></MasterBar>
    <MasterBar><Time>4/4</Time><Bars>2 3</Bars></MasterBar>
  </MasterBars>
  <Bars>
    <Bar id="0"><Voices>0</Voices></Bar>
    <Bar id="1"><Voices>-1</Voices></Bar>
    <Bar id="2"><Voices>0</Voices></Bar>
    <Bar id="3"><Voices>1</Voices></Bar>
  </Bars>
  <Voices>
    <Voice id="0"><Beats>0</Beats></Voice>
    <Voice id="1"><Beats>1</Beats></Voice>
  </Voices>
  <Beats>
    <Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat>
    <Beat id="1"><Rhythm ref="0"/><Notes>1</Notes></Beat>
  </Beats>
  <Notes>
    <Note id="0"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>0</Fret></Property></Properties></Note>
    <Note id="1"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>3</Fret></Property></Properties></Note>
  </Notes>
  <Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms>
</GPIF>`;

    const gp = parseGpifXml(gpif, { preferredInstrument: 'bass' });
    expect(gp.tracks).toHaveLength(2);
    expect(gp.instrument).toBe('bass');
    expect(gp.tuning.stringCount).toBe(4);
    // Bass rests in bar 0 and enters in bar 1 — exact 1:1 MasterBar alignment preserved!
    expect(gp.bars).toHaveLength(2);
    expect(gp.bars[0]!.columns.flatMap((c) => c.notes)).toHaveLength(0);
    expect(gp.bars[1]!.columns.flatMap((c) => c.notes).map((n) => [n.stringIndex, n.fret, n.midiNote])).toEqual([
      [3, 3, 31],
    ]);

    // MusicXML with repeated <staff-details> across measures + leading rest bar in bass part
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Bass</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time>
        <staff-details>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <note><rest/><duration>16</duration></note>
    </measure>
    <measure number="2">
      <attributes>
        <staff-details>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>1</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
        </staff-details>
      </attributes>
      <note><duration>4</duration><notations><technical><string>4</string><fret>5</fret></technical></notations></note>
    </measure>
  </part>
</score-partwise>`;

    const mxml = parseMusicXmlTab(xml);
    expect(mxml.tuning.stringCount).toBe(4);
    expect(mxml.bars).toHaveLength(2);
    expect(mxml.bars[0]!.columns.flatMap((c) => c.notes)).toHaveLength(0);
    expect(mxml.bars[1]!.columns.flatMap((c) => c.notes)[0]!.midiNote).toBe(33);
  });

  describe('PDF lifecycle cleanup guards (AUD-MEM-002)', () => {
    afterEach(() => {
      vi.doUnmock('pdfjs-dist/legacy/build/pdf.mjs');
      vi.doUnmock('pdfjs-dist');
      vi.resetModules();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('destroys pdfjs loadingTask even when loadingTask.promise rejects', async () => {
      const destroy = vi.fn().mockResolvedValue(undefined);
      const fakePdfjs = {
        OPS: {
          constructPath: 91,
          moveTo: 13,
          lineTo: 14,
          rectangle: 19,
          transform: 12,
          save: 10,
          restore: 11,
          paintImageXObject: 85,
        },
        GlobalWorkerOptions: { workerSrc: '' },
        getDocument: vi.fn(() => ({
          promise: Promise.reject(new Error('Corrupt PDF stream')),
          destroy,
        })),
      };

      vi.resetModules();
      vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', () => fakePdfjs);
      vi.doMock('pdfjs-dist', () => fakePdfjs);
      const { parsePdfTabLocally: parseWithMock } = await import('./localPdfTabEngine');

      await expect(parseWithMock(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).rejects.toThrow(
        'Corrupt PDF stream',
      );
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('always runs page.cleanup() and clears resolvePdfObj timer on failure', async () => {
      vi.useFakeTimers();
      const headerCleanup = vi.fn();
      const headerPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getTextContent: vi.fn().mockRejectedValue(new Error('bad text layer')),
          cleanup: headerCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      expect(await extractPdfHeaderMeta(headerPdf)).toEqual({});
      expect(headerCleanup).toHaveBeenCalledTimes(1);

      const xobjCleanup = vi.fn();
      const canvases: Array<{ width: number; height: number }> = [];
      vi.stubGlobal('document', {
        createElement: vi.fn(() => {
          const canvas = {
            width: 0,
            height: 0,
            getContext: vi.fn(() => null),
          };
          canvases.push(canvas);
          return canvas;
        }),
      });

      const xobjPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getOperatorList: vi.fn().mockResolvedValue({
            fnArray: [85, 85],
            argsArray: [['img_bitmap'], ['img_throw']],
          }),
          objs: {
            has: (name: string) => name === 'img_bitmap',
            get: (name: string, _cb?: (v: unknown) => void) => {
              if (name === 'img_bitmap') {
                return { width: 500, height: 120, bitmap: {} as ImageBitmap };
              }
              throw new Error('sync objs failure');
            },
          },
          cleanup: xobjCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      const systems = await extractEmbeddedPdfSystems(xobjPdf, 85);
      expect(systems).toEqual([]);
      expect(xobjCleanup).toHaveBeenCalledTimes(1);
      expect(canvases).toHaveLength(1);
      expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
      expect(vi.getTimerCount()).toBe(0);

      // Also verify drawImage failure resets canvas 0x0 and runs page.cleanup()
      const drawThrowCleanup = vi.fn();
      const throwingCanvasList: Array<{ width: number; height: number }> = [];
      vi.stubGlobal('document', {
        createElement: vi.fn(() => {
          const canvas = {
            width: 0,
            height: 0,
            getContext: vi.fn(() => ({
              drawImage: () => {
                throw new Error('detached bitmap');
              },
            })),
          };
          throwingCanvasList.push(canvas);
          return canvas;
        }),
      });
      const drawThrowPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getOperatorList: vi.fn().mockResolvedValue({
            fnArray: [85],
            argsArray: [['img_bitmap']],
          }),
          objs: {
            has: () => true,
            get: () => ({ width: 500, height: 120, bitmap: {} as ImageBitmap }),
          },
          cleanup: drawThrowCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      await expect(extractEmbeddedPdfSystems(drawThrowPdf, 85)).rejects.toThrow('detached bitmap');
      expect(drawThrowCleanup).toHaveBeenCalledTimes(1);
      expect(throwingCanvasList[0]).toMatchObject({ width: 0, height: 0 });
    });

    it('always runs page.cleanup() and resets canvas to 0x0 on null 2D context or render failure', async () => {
      const canvases: Array<{ width: number; height: number }> = [];
      let nextCtx: Record<string, unknown> | null = null;
      vi.stubGlobal('document', {
        createElement: vi.fn(() => {
          const canvas = {
            width: 0,
            height: 0,
            getContext: vi.fn(() => nextCtx),
          };
          canvases.push(canvas);
          return canvas;
        }),
      });

      const nullCtxCleanup = vi.fn();
      const nullCtxPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: () => ({ width: 400, height: 600 }),
          render: vi.fn(),
          cleanup: nullCtxCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      expect(await rasterizePdfPagesToSystems(nullCtxPdf)).toEqual([]);
      expect(nullCtxCleanup).toHaveBeenCalledTimes(1);
      expect(canvases[0]).toMatchObject({ width: 0, height: 0 });

      nextCtx = {
        fillStyle: '',
        fillRect: vi.fn(),
        getImageData: vi.fn(),
      };
      const renderFailCleanup = vi.fn();
      const renderFailPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: () => ({ width: 400, height: 600 }),
          render: vi.fn(() => ({ promise: Promise.reject(new Error('GPU render error')) })),
          cleanup: renderFailCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      await expect(rasterizePdfPagesToSystems(renderFailPdf)).rejects.toThrow('GPU render error');
      expect(renderFailCleanup).toHaveBeenCalledTimes(1);
      expect(canvases[1]).toMatchObject({ width: 0, height: 0 });

      // Vector PDF extractor also cleans up page even if operator list fails
      const vectorFailCleanup = vi.fn();
      const vectorFailPdf = {
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getTextContent: vi.fn().mockResolvedValue({ items: [] }),
          getOperatorList: vi.fn().mockRejectedValue(new Error('bad operator list')),
          cleanup: vectorFailCleanup,
        }),
      } as unknown as PDFDocumentProxy;

      await expect(
        extractVectorPdfTabs(vectorFailPdf, {
          constructPath: 91,
          moveTo: 13,
          lineTo: 14,
          rectangle: 19,
          transform: 12,
          save: 10,
          restore: 11,
        }),
      ).rejects.toThrow('bad operator list');
      // Called once in extractPdfHeaderMeta and once in extractVectorPdfTabs
      expect(vectorFailCleanup).toHaveBeenCalledTimes(2);
    });
  });
});
