import { describe, expect, it } from 'vitest';
import {
  createBlankTabDocument,
  setFretAtCursor,
  setRestAtCursor,
  toggleTieAtCursor,
  updateMeasureMeta,
} from './tabBuilder';
import { addTrackToDocument, updateActiveTrackBars } from './tabTracks';
import { DEFAULT_BASS_TUNING_CONFIG } from './tuning';
import { parseMusicXmlTab } from '../audio/tabImport/musicXmlParser';
import {
  cycleBarVolta,
  toggleAccent,
  toggleBarRepeat,
  toggleDeadNoteAtCursor,
  toggleGhostNote,
  toggleHarmonic,
} from './tabAuthoringOps';
import { exportTabDocumentToAscii, exportTabDocumentToMusicXml } from './tabExporters';

describe('tabExporters (MusicXML for Guitar Pro & ASCII)', () => {
  it('preserves separate authored rests in a MusicXML round-trip', () => {
    const doc = createBlankTabDocument('Rest entry', null, 120);
    let bars = updateMeasureMeta(doc.bars, 0, { beats: 2, stepsPerBeat: 2 });
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 4);
    for (const stepInBar of [1, 2, 3]) {
      bars = setRestAtCursor(bars, { barIndex: 0, stepInBar, stringIndex: 5 }, '1/8');
    }

    const xml = exportTabDocumentToMusicXml({ ...doc, bars });
    const reparsed = parseMusicXmlTab(xml);
    expect(reparsed.bars[0]!.columns.map((col) => col.restDurationSteps)).toEqual([undefined, 1, 1, 1]);
    expect(reparsed.bars[0]!.columns[0]!.notes[0]!.fret).toBe(4);
  });

  it('exports multi-track MusicXML with tunings, frets, dead notes, harmonics, ghost, accent, compound meter, repeats, and voltas', () => {
    let doc = createBlankTabDocument('Iron Study', 'Guitarist Tools', 150);
    let bars = updateMeasureMeta(doc.bars, 0, { beats: 6, beatType: 8 });
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 12, '1/8');
    bars = toggleHarmonic(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, null, 'natural');
    bars = toggleAccent(bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, null);
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 4 }, 7, '1/8');
    bars = toggleGhostNote(bars, { barIndex: 0, stepInBar: 4, stringIndex: 4 }, null);
    bars = toggleDeadNoteAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 5 }, '1/16');
    bars = toggleBarRepeat(bars, 0, 'start');
    bars = toggleBarRepeat(bars, 0, 'end');
    bars = cycleBarVolta(bars, 0); // 1st ending
    doc = { ...doc, bars };
    doc = addTrackToDocument(doc, 'Lead Harmony', 'lead');

    const xml = exportTabDocumentToMusicXml(doc);
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain('<work-title>Iron Study</work-title>');
    expect(xml).toContain('<part-name>Lead Harmony</part-name>');
    expect(xml).toContain('<beats>6</beats><beat-type>8</beat-type>');
    expect(xml).toContain('<fret>12</fret>');
    expect(xml).toContain('<harmonic><natural/></harmonic>');
    expect(xml).toContain('<accent/>');
    expect(xml).toContain('<notehead parentheses="yes">normal</notehead>');
    expect(xml).toContain('<notehead>x</notehead>');
    expect(xml).toContain('<ending number="1" type="start"/>');
    expect(xml).toContain('<repeat direction="forward"/>');
    expect(xml).toContain('<repeat direction="backward" times="2"/>');

    const ascii = exportTabDocumentToAscii(doc);
    expect(ascii).toContain('Iron Study');
    expect(ascii).toContain('[Lead Harmony]');
  });

  it('exports and round-trips multi-track Guitar + 4-string Bass MusicXML with exact staff-lines', () => {
    let doc = createBlankTabDocument('Groove Duo', 'Studio', 118);
    doc = updateActiveTrackBars(
      doc,
      setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 3, '1/4'),
    );
    doc = addTrackToDocument(doc, 'Bass', 'bass');
    doc = updateActiveTrackBars(
      doc,
      setFretAtCursor(
        doc.bars,
        { barIndex: 0, stepInBar: 0, stringIndex: 3 },
        0,
        '1/4',
        DEFAULT_BASS_TUNING_CONFIG,
      ),
    );

    const xml = exportTabDocumentToMusicXml(doc);
    expect(xml).toContain('<staff-lines>6</staff-lines>');
    expect(xml).toContain('<staff-lines>4</staff-lines>');

    const reparsed = parseMusicXmlTab(xml, { preferredInstrument: 'bass' });
    expect(reparsed.tracks).toHaveLength(2);
    expect(reparsed.instrument).toBe('bass');
    expect(reparsed.tuning.stringCount).toBe(4);
    expect(reparsed.bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(28);
  });

  it('bounds overlapping note durations so measure totals strictly equal steps (AUD-036)', () => {
    const doc = createBlankTabDocument('Overlap Timing', 'Studio', 120);
    // 4/4, 16 steps: quarter note (4 steps) at step 0 overlapped by 8th note at step 2 and quarter at step 3
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 2, stringIndex: 4 }, 2, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 3, stringIndex: 3 }, 2, '1/4');

    const xml = exportTabDocumentToMusicXml({ ...doc, bars });
    const measure1Match = /<measure number="1"[^>]*>([\s\S]*?)<\/measure>/.exec(xml);
    expect(measure1Match).not.toBeNull();
    const measure1 = measure1Match![1]!;
    expect(measure1).toContain('<backup><duration>16</duration></backup>');
    // Track MusicXML cursor across <note>/<backup>/<forward> and verify each voice totals 16.
    const timelineRe = /<(note|backup|forward)(?=[\s/>])[\s\S]*?<\/\1>/gi;
    let cursor = 0;
    const voiceTotals = new Map<string, number>();
    let entry: RegExpExecArray | null;
    while ((entry = timelineRe.exec(measure1)) !== null) {
      const tag = entry[1]!.toLowerCase();
      const block = entry[0];
      const durMatch = /<duration>(\d+)<\/duration>/.exec(block);
      const dur = durMatch ? Number(durMatch[1]) : 0;
      if (tag === 'backup') {
        cursor -= dur;
      } else if (tag === 'forward') {
        cursor += dur;
      } else if (!/<chord\s*\/>/.test(block)) {
        cursor += dur;
        const voiceMatch = /<voice>(\d+)<\/voice>/.exec(block);
        const voiceKey = voiceMatch?.[1] ?? '1';
        voiceTotals.set(voiceKey, (voiceTotals.get(voiceKey) ?? 0) + dur);
      }
    }
    expect(cursor).toBe(16);
    expect(voiceTotals.get('1')).toBe(16);
    expect(voiceTotals.get('2')).toBe(16);

    const reparsed = parseMusicXmlTab(xml);
    const bar0 = reparsed.bars[0]!;
    expect(bar0.columns[0]!.notes[0]!.fret).toBe(0);
    expect(bar0.columns[2]!.notes[0]!.fret).toBe(2);
    expect(bar0.columns[3]!.notes[0]!.fret).toBe(2);
  });

  it('emits <tie type="start"/> and round-trips same-bar, chained, and cross-barline ties (AUD-036)', () => {
    const doc = createBlankTabDocument('Tied Sustain', 'Studio', 120);
    // Bar 0: step 0 -> step 4 (tied) -> step 8 (tied); step 12 -> Bar 1 step 0 (cross-barline tied)
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 2 }, 7, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, 7, '1/4');
    bars = toggleTieAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 });
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 2 }, 7, '1/4');
    bars = toggleTieAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 2 });
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 12, stringIndex: 5 }, 3, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 1, stepInBar: 0, stringIndex: 5 }, 3, '1/4');
    bars = toggleTieAtCursor(bars, { barIndex: 1, stepInBar: 0, stringIndex: 5 });

    const xml = exportTabDocumentToMusicXml({ ...doc, bars });
    const measures = xml.match(/<measure number="\d+"[^>]*>[\s\S]*?<\/measure>/g) ?? [];
    expect(measures.length).toBeGreaterThanOrEqual(2);

    const m1Notes = (measures[0]!.match(/<note>[\s\S]*?<\/note>/g) ?? []).filter(
      (b) => !/<rest\s*\/>/.test(b),
    );
    expect(m1Notes).toHaveLength(4);
    // Step 0: tie start only
    expect(m1Notes[0]).toContain('<tie type="start"/>');
    expect(m1Notes[0]).toContain('<tied type="start"/>');
    expect(m1Notes[0]).not.toContain('<tie type="stop"/>');
    // Step 4 (middle of chain): both stop and start
    expect(m1Notes[1]).toContain('<tie type="stop"/>');
    expect(m1Notes[1]).toContain('<tie type="start"/>');
    expect(m1Notes[1]).toContain('<tied type="stop"/>');
    expect(m1Notes[1]).toContain('<tied type="start"/>');
    // Step 8 (end of chain): stop only
    expect(m1Notes[2]).toContain('<tie type="stop"/>');
    expect(m1Notes[2]).not.toContain('<tie type="start"/>');
    // Step 12 (origin of cross-barline tie): start only
    expect(m1Notes[3]).toContain('<tie type="start"/>');
    expect(m1Notes[3]).toContain('<tied type="start"/>');
    expect(m1Notes[3]).not.toContain('<tie type="stop"/>');

    const m2Notes = (measures[1]!.match(/<note>[\s\S]*?<\/note>/g) ?? []).filter(
      (b) => !/<rest\s*\/>/.test(b),
    );
    expect(m2Notes).toHaveLength(1);
    expect(m2Notes[0]).toContain('<tie type="stop"/>');
    expect(m2Notes[0]).toContain('<tied type="stop"/>');

    // Roundtrip through parseMusicXmlTab preserves all ties & timing
    const reparsed = parseMusicXmlTab(xml);
    const bar0Notes = reparsed.bars[0]!.columns.flatMap((c) =>
      c.notes.map((n) => ({ step: c.stepInBar, fret: n.fret, tied: Boolean(n.tied) })),
    );
    expect(bar0Notes).toEqual([
      { step: 0, fret: 7, tied: false },
      { step: 2, fret: 7, tied: true },
      { step: 4, fret: 7, tied: true },
      { step: 6, fret: 3, tied: false },
    ]);
    expect(reparsed.bars[1]!.columns[0]!.notes[0]).toMatchObject({
      stringIndex: 5,
      fret: 3,
      tied: true,
    });
  });

  it('exports 2-voice chord-melody bars with <voice>1</voice>, <backup>, <voice>2</voice> and round-trips cleanly', () => {
    const doc = createBlankTabDocument('Chord Melody', 'Studio', 100);
    // 4/4, 16 steps:
    // Beat 1-2: half chord (8 steps)
    // Beat 3-4: Voice 2 half chord (8 steps, NOT split into tied quarters) under Voice 1 quarter + quarter (4 + 4 steps)
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 3, '1/2');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 0 }, 0, '1/2');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 3 }, 3, '1/2');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 2 }, 2, '1/2');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 8, stringIndex: 0 }, 8, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 12, stringIndex: 0 }, 7, '1/4');

    const xml = exportTabDocumentToMusicXml({ ...doc, bars });
    expect(xml).toContain('<voice>1</voice>');
    expect(xml).toContain('<backup><duration>16</duration></backup>');
    expect(xml).toContain('<voice>2</voice>');

    // Verify Voice 2 emits an un-fractured half note (duration 8, type half)
    const afterBackup = xml.split('<backup><duration>16</duration></backup>')[1]!;
    expect(afterBackup).toMatch(/<duration>8<\/duration>[\s\S]*?<voice>2<\/voice>[\s\S]*?<type>half<\/type>/);

    // Round-trip preserves all notes at their exact positions
    const reparsed = parseMusicXmlTab(xml);
    const notes = reparsed.bars[0]!.columns.flatMap(col =>
      col.notes.map(n => ({ step: col.stepInBar, string: n.stringIndex, fret: n.fret })),
    );
    expect(notes).toContainEqual({ step: 0, string: 4, fret: 3 });
    expect(notes).toContainEqual({ step: 0, string: 0, fret: 0 });
    expect(notes).toContainEqual({ step: 4, string: 3, fret: 3 });
    expect(notes).toContainEqual({ step: 4, string: 2, fret: 2 });
    expect(notes).toContainEqual({ step: 4, string: 0, fret: 8 });
    expect(notes).toContainEqual({ step: 6, string: 0, fret: 7 });
  });

  it('omits <backup> and <voice> tags on single-voice measures', () => {
    const doc = createBlankTabDocument('Single Voice', 'Studio', 120);
    const bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/4');
    const xml = exportTabDocumentToMusicXml({ ...doc, bars });
    expect(xml).not.toContain('<backup>');
    expect(xml).not.toContain('<voice>');
  });

  it('sanitizes dynamic/tempoRamp/control chars and prevents false Voice 2 cross-barline ties', () => {
    const doc = createBlankTabDocument('Title\x00\x07Test', 'Artist', 120);
    const bar0 = {
      ...doc.bars[0]!,
      stepsPerBar: 16,
      tempoRamp: 'rit/></words><injected/>' as unknown as 'rit',
      columns: doc.bars[0]!.columns.map((col, idx) => {
        if (idx === 0) {
          return {
            ...col,
            dynamic: 'f/></dynamics><words>hack</words><dynamics><f' as unknown as 'f',
            notes: [
              { stringIndex: 4, fret: 3, midiNote: 48, durationSteps: 4, voice: 2 as const },
              { stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 16, voice: 1 as const },
            ],
          };
        }
        return col;
      }),
    };
    const bar1 = {
      ...doc.bars[1]!,
      stepsPerBar: 16,
      columns: doc.bars[1]!.columns.map((col, idx) => {
        if (idx === 0) {
          return {
            ...col,
            notes: [
              { stringIndex: 4, fret: 3, midiNote: 48, durationSteps: 4, tied: true, voice: 1 as const },
            ],
          };
        }
        return col;
      }),
    };
    const xml = exportTabDocumentToMusicXml({ ...doc, bars: [bar0, bar1] });
    expect(xml).not.toContain('\x00');
    expect(xml).not.toContain('\x07');
    expect(xml).not.toContain('<injected/>');
    expect(xml).not.toContain('<words>hack</words>');
    const afterBackup = xml.split('<backup><duration>16</duration></backup>')[1]!.split('</measure>')[0]!;
    expect(afterBackup).not.toContain('<tie type="start"/>');

    // Escaped entity round-trip must not double-decode &amp;lt;
    const entityDoc = createBlankTabDocument('A &lt; B', 'Studio', 120);
    const entityXml = exportTabDocumentToMusicXml(entityDoc);
    expect(entityXml).toContain('<work-title>A &amp;lt; B</work-title>');
    expect(parseMusicXmlTab(entityXml).title).toBe('A &lt; B');
  });
});
