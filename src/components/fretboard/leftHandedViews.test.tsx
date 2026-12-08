import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BARRE_CHORDS } from '../../domain/barreChords';
import { listBendCandidates } from '../../domain/bending';
import { MUTED_FRETBOARD_VOICING } from '../../domain/strummingPatterns';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';
import { BendFretboardSvg } from '../bending/BendFretboardSvg';
import { OpenChordFretboard } from '../chords/OpenChordFretboard';
import chordStyles from '../chords/OpenChordProgressionsDrill.module.css';
import chordCssSource from '../chords/OpenChordProgressionsDrill.module.css?raw';
import { Fretboard } from './Fretboard';
import fretboardStyles from './Fretboard.module.css';

function extractMatches(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((m) => m[1] ?? '');
}

describe('left-handed horizontal fretboard mirroring', () => {
  it('reverses Fretboard fret numbers (22 -> 0) while keeping standard string order (e -> E)', () => {
    const emptyNote = () => null;
    const standardHtml = renderToStaticMarkup(
      <Fretboard getNote={emptyNote} tuning={DEFAULT_GUITAR_TUNING_CONFIG} leftHanded={false} />,
    );
    const leftHtml = renderToStaticMarkup(
      <Fretboard getNote={emptyNote} tuning={DEFAULT_GUITAR_TUNING_CONFIG} leftHanded />,
    );

    const fretNumPattern = new RegExp(`class="[^"]*${fretboardStyles.fretNum}[^"]*">(\\d+)<`, 'g');
    const openLabelPattern = new RegExp(`class="${fretboardStyles.openLabel}"[^>]*>([^<]+)<`, 'g');

    expect(extractMatches(standardHtml, fretNumPattern)).toEqual(
      Array.from({ length: 23 }, (_, i) => String(i)),
    );
    expect(extractMatches(leftHtml, fretNumPattern)).toEqual(
      Array.from({ length: 23 }, (_, i) => String(22 - i)),
    );
    expect(extractMatches(standardHtml, openLabelPattern)).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);
    expect(extractMatches(leftHtml, openLabelPattern)).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);
    expect(standardHtml).not.toContain(fretboardStyles.leftHanded);
    expect(leftHtml).toContain(fretboardStyles.leftHanded);
  });

  it('keeps barre and muted-hand strip top/bottom caps aligned with unreversed string rows in OpenChordFretboard', () => {
    const barreHtml = renderToStaticMarkup(
      <OpenChordFretboard
        voicing={BARRE_CHORDS.F}
        tuning={DEFAULT_GUITAR_TUNING_CONFIG}
        status="idle"
        matchedStrings={new Set()}
        wrongNotes={[]}
        leftHanded
      />,
    );

    const rowChunks = barreHtml.split(`class="${chordStyles.stringRow}"`).slice(1);
    expect(rowChunks).toHaveLength(6);

    const rowLabels = rowChunks.map((chunk) => {
      const match = chunk.match(new RegExp(`class="${chordStyles.stringName}[^"]*">([^<]+)<`));
      return match?.[1];
    });
    expect(rowLabels).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);

    // Top row (sIdx = 0, high e) must carry barreStripTop, bottom row (sIdx = 5, low E) barreStripBottom
    expect(rowChunks[0]).toContain(chordStyles.barreStripTop);
    expect(rowChunks[0]).not.toContain(chordStyles.barreStripBottom);
    expect(rowChunks[5]).toContain(chordStyles.barreStripBottom);
    expect(rowChunks[5]).not.toContain(chordStyles.barreStripTop);
    expect(barreHtml).toContain(chordStyles.fretboardLeftHanded);

    const mutedHtml = renderToStaticMarkup(
      <OpenChordFretboard
        voicing={MUTED_FRETBOARD_VOICING}
        tuning={DEFAULT_GUITAR_TUNING_CONFIG}
        status="idle"
        matchedStrings={new Set()}
        wrongNotes={[]}
        leftHanded
      />,
    );
    const mutedRows = mutedHtml.split(`class="${chordStyles.stringRow}"`).slice(1);
    expect(mutedRows).toHaveLength(6);
    expect(mutedRows[0]).toContain(chordStyles.barreStripTop);
    expect(mutedRows[0]).not.toContain(chordStyles.barreStripBottom);
    expect(mutedRows[5]).toContain(chordStyles.barreStripBottom);
    expect(mutedRows[5]).not.toContain(chordStyles.barreStripTop);
  });

  it('isolates LTR text direction inside RTL OpenChordFretboard so sharp notes (F#, C#) never flip', () => {
    expect(chordCssSource).toMatch(
      /\.fretboardLeftHanded\s+\.noteDot[\s\S]*direction:\s*ltr;[\s\S]*unicode-bidi:\s*isolate;/,
    );
  });

  it('mirrors BendFretboardSvg fret X positions and string label gutter horizontally', () => {
    const prompt = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
    })[0]!;

    const standardSvg = renderToStaticMarkup(
      <BendFretboardSvg prompt={prompt} zone="idle" tuning={DEFAULT_GUITAR_TUNING_CONFIG} leftHanded={false} />,
    );
    const leftSvg = renderToStaticMarkup(
      <BendFretboardSvg prompt={prompt} zone="idle" tuning={DEFAULT_GUITAR_TUNING_CONFIG} leftHanded />,
    );

    const fretTextRegex = /<text x="([\d.]+)"[^>]*class="[^"]*fretNumLabel[^"]*">(\d+)<\/text>/g;
    const standardFrets = [...standardSvg.matchAll(fretTextRegex)].map((m) => ({
      x: Number(m[1]),
      fret: Number(m[2]),
    }));
    const leftFrets = [...leftSvg.matchAll(fretTextRegex)].map((m) => ({
      x: Number(m[1]),
      fret: Number(m[2]),
    }));

    expect(standardFrets.length).toBeGreaterThanOrEqual(6);
    expect(leftFrets.length).toBe(standardFrets.length);
    // Standard: lower frets have smaller X; Left-handed: lower frets have larger X
    expect(standardFrets[0]!.x).toBeLessThan(standardFrets[standardFrets.length - 1]!.x);
    expect(leftFrets[0]!.x).toBeGreaterThan(leftFrets[leftFrets.length - 1]!.x);

    const stringTextRegex = /<text x="([\d.]+)" y="([\d.]+)"[^>]*class="[^"]*stringLabel[^"]*">([^<]+)<\/text>/g;
    const standardStrings = [...standardSvg.matchAll(stringTextRegex)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      label: m[3],
    }));
    const leftStrings = [...leftSvg.matchAll(stringTextRegex)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      label: m[3],
    }));

    expect(standardStrings.map((s) => s.label)).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);
    expect(leftStrings.map((s) => s.label)).toEqual(['e', 'B', 'G', 'D', 'A', 'E']);
    expect(leftStrings.map((s) => s.y)).toEqual(standardStrings.map((s) => s.y));
    // String labels move from left gutter (x=20) to right gutter (x > board width)
    expect(standardStrings[0]!.x).toBeLessThan(50);
    expect(leftStrings[0]!.x).toBeGreaterThan(200);
  });
});
