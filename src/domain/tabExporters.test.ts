import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setFretAtCursor, setRestAtCursor, updateMeasureMeta } from './tabBuilder';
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
});
