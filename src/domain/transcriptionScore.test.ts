import { parseOnly } from 'abcjs';
import { describe, expect, it } from 'vitest';
import { toggleTripletNotes } from './tabAuthoringOps';
import { createEmptyBar } from './tabBuilder';
import type { TabBar, TabNote } from './tabModel';
import {
  hasIndependentVoices,
  measureVoiceEvents,
  partitionBarVoices,
  transcriptionScore,
} from './transcriptionScore';

const note = (midiNote: number, durationSteps = 1, stringIndex = 0): TabNote =>
  ({ midiNote, fret: 0, durationSteps, stringIndex });

function render(bars: TabBar[], capo = 0, instrument: 'guitar' | 'bass' = 'guitar') {
  const score = transcriptionScore({ bars, instrument, capo });
  const tune = score.afterParsing(parseOnly(score.abc)[0]);
  expect(tune.warnings).toBeUndefined();
  const notes = tune.lines.flatMap(line => line.staff![0]!.voices![0]!.filter(v => v.el_type === 'note'));
  expect(notes).toHaveLength(score.events.length);
  return { ...score, notes };
}

describe('transcription notation', () => {
  it('honors written roots, octave boundaries and changes back to key spelling for N.C.', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.chordName = 'Gbmaj7';
    bar.columns[0]!.chordSpec = { rootPc: 6, quality: 'maj7', inversion: 0, spacing: 'any' };
    bar.columns[1]!.chordName = 'Abm';
    bar.columns[2]!.chordName = 'C#m(maj7)';
    bar.columns[3]!.chordName = 'N.C.';
    [54, 47, 48, 54].forEach((midi, step) => bar.columns[step]!.notes.push(note(midi)));
    expect(render([bar]).notes.map(n => n.pitches![0]!.name)).toEqual(['_G', '_C', '^B,', '^F']);
  });

  it('separates the flat and sharp ninth of an altered dominant on the staff', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.chordName = 'C7alt';
    bar.columns[0]!.notes = [note(63, 4), note(61, 4, 1)];
    expect(render([bar]).notes[0]!.pitches!.map(p => p.name)).toEqual(["^C'", "^D'"]);
  });

  it('retains the original spelling of sustained notes when the backing changes', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.chordName = 'Cm';
    bar.columns[0]!.notes = [note(51, 4, 3)];
    bar.columns[2]!.chordName = 'B';
    bar.columns[2]!.notes = [note(63, 2)];
    expect(render([bar]).notes.map(n => n.pitches!.map(p => p.name))).toEqual([['_E'], ['E', "^D'"]]);
  });

  it('uses written octaves and capo, cancels accidentals within a bar and resets them at the barline', () => {
    const a = createEmptyBar(0, 4, 4);
    const b = createEmptyBar(1, 4, 4);
    [40,40,39,40].forEach((midi, i) => a.columns[i]!.notes.push(note(midi)));
    b.columns[0]!.notes.push(note(40, 4));
    const { abc, notes } = render([a, b], 2);
    expect(abc).toContain('clef=treble-8');
    expect(notes.map(n => n.pitches![0]!.name)).toEqual(['^F,', 'F,', '=F,', '^F,', '^F,']);
    b.columns[0]!.notes = [note(28, 4)];
    expect(render([b], 0, 'bass').abc).toContain('clef=bass-8\n E,,128');
  });

  it('preserves adjacent authored rests, gaps, dotted values, mixed meters and the matching TAB positions', () => {
    const a = createEmptyBar(0, 4, 16);
    a.columns[0]!.restDurationSteps = 2;
    a.columns[2]!.restDurationSteps = 2;
    a.columns[4]!.notes.push(note(60, 6));
    const b = { ...createEmptyBar(1, 7, 14), beatType: 8 as const, keySignature: 'Bb' };
    b.columns[2]!.notes.push(note(58, 12));
    const { abc, notes, events } = render([a, b]);
    expect(abc).toContain('[M:7/8][K:Bb]');
    expect(events.map(e => [e.bar, e.step])).toEqual([[0,0],[0,2],[0,4],[0,10],[1,0],[1,2]]);
    expect(notes.map(n => n.duration)).toEqual([1/8,1/8,3/8,3/8,1/8,3/4]);
    expect(notes.at(-1)!.pitches![0]!.accidental).toBeUndefined();
  });

  it('ties held voices through chord changes and across bars without tying a new attack', () => {
    const a = createEmptyBar(0, 4, 4);
    a.columns[0]!.notes.push(note(64, 4));
    a.columns[1]!.notes.push(note(55, 1, 2));
    const b = createEmptyBar(1, 4, 4);
    b.columns[0]!.notes.push({ ...note(64, 2), tied: true });
    b.columns[2]!.notes.push(note(64, 2));
    const { notes } = render([a, b]);
    expect(notes.map(n => n.pitches?.length)).toEqual([1,2,1,1,1]);
    expect(notes[1]!.pitches![0]!.endTie).toBeUndefined();
    expect(notes[1]!.pitches![1]).toMatchObject({ endTie:true, startTie:{} });
    expect(notes[3]!.pitches![0]!.endTie).toBe(true);
    expect(notes[4]!.pitches![0]!.endTie).toBeUndefined();
  });

  it('uses actual grid spacing for tuplets while leaving full beats intact', () => {
    const bar = createEmptyBar(0, 4, 12);
    [0,1,2].forEach(i => bar.columns[i]!.notes.push(note(60 + i)));
    bar.columns[3]!.notes.push(note(64, 3));
    const { abc, notes } = render([bar]);
    expect(abc).toContain('(3:2:3');
    expect(notes.map(n => n.duration)).toEqual([1/8,1/8,1/8,1/4,1/2]);
  });

  it('brackets editor triplets on a straight grid without changing the timing of notes or rests', () => {
    const bar = createEmptyBar(0);
    for (const i of [0,2,4,6]) bar.columns[i]!.notes.push(note(60 + i, 2));
    const selected = toggleTripletNotes([bar], {barIndex:0, stepInBar:0, stringIndex:0},
      {startBar:0, startStep:0, endBar:0, endStep:4});
    const { events, notes } = render(selected);
    expect(events.map(e => e.step)).toEqual([0,2,4,6,8]);
    expect(notes[0]).toMatchObject({startTriplet:3, tripletMultiplier:1});
    expect(notes[2]).toMatchObject({endTriplet:true});
    expect(notes[3]).not.toHaveProperty('startTriplet');
    expect(notes.map(n => n.duration)).toEqual([1/8,1/8,1/8,1/8,1/2]);
  });

  it('groups consecutive marked attacks, including chords, and never nests an inferred tuplet', () => {
    const bar = createEmptyBar(0);
    for (const i of [0,1,2,3,4,5,6]) bar.columns[i]!.notes.push({...note(60), tuplet:3});
    bar.columns[0]!.notes.push(note(55, 3, 1));
    bar.columns[7]!.notes.push({...note(64), tuplet:5});
    const { notes } = render([bar]);
    expect(notes[0]).toMatchObject({startTriplet:3, tripletR:3});
    expect(notes[3]).toMatchObject({startTriplet:3, tripletR:3});
    expect(notes[6]).toMatchObject({startTriplet:3, endTriplet:true});
    expect(notes[7]).toMatchObject({startTriplet:5, endTriplet:true});

    const triplets = createEmptyBar(0, 4, 12);
    for (const i of [0,1,2]) triplets.columns[i]!.notes.push({...note(60), tuplet:3});
    const grid = render([triplets]);
    expect(grid.notes[0]).toMatchObject({startTriplet:3, tripletMultiplier:2/3, tripletR:3});
  });

  it('keeps one full-measure rest per empty bar across meter changes', () => {
    const { notes } = render([createEmptyBar(0), { ...createEmptyBar(1, 5), beatType: 8 }]);
    expect(notes.map(n => n.duration)).toEqual([1, 5/8]);
    expect(notes.map(n => n.rest?.type)).toEqual(['whole','whole']);
  });

  it('spells written slash basses, lower polychord roots, and cross-barline tied continuations accurately', () => {
    const slashC = createEmptyBar(0, 4, 4);
    slashC.columns[0]!.chordName = 'C/Bb';
    slashC.columns[0]!.notes = [note(46, 4, 4), note(48, 4, 3), note(52, 4, 2), note(55, 4, 1)];
    const { abc: slashCAbc } = transcriptionScore({ bars: [slashC], instrument: 'guitar', capo: 0 });
    expect(slashCAbc).toContain('_B');
    expect(slashCAbc).not.toContain('^A');

    const slashF = { ...createEmptyBar(0, 4, 4), keySignature: 'F' };
    slashF.columns[0]!.chordName = 'Dm/F#';
    slashF.columns[0]!.notes = [note(42, 4, 5), note(50, 4, 3), note(53, 4, 2), note(57, 4, 1)];
    const { abc: slashFAbc } = transcriptionScore({ bars: [slashF], instrument: 'guitar', capo: 0 });
    expect(slashFAbc).toContain('^F');
    expect(slashFAbc).not.toContain('_G');

    const poly = createEmptyBar(0, 4, 4);
    poly.columns[0]!.chordName = 'Fm over Gb';
    poly.columns[0]!.notes = [note(42, 4, 5), note(46, 4, 4), note(49, 4, 3), note(53, 4, 2)];
    const { abc: polyAbc } = transcriptionScore({ bars: [poly], instrument: 'guitar', capo: 0 });
    expect(polyAbc).toContain('_G');
    expect(polyAbc).toContain('_B');
    expect(polyAbc).toContain('_D');
    expect(polyAbc).not.toContain('^F');

    const bar1 = createEmptyBar(0, 4, 8);
    bar1.columns[0]!.chordName = 'Bmaj13';
    bar1.columns[7]!.notes = [note(68, 1, 0)]; // G#4 anticipation
    const bar2 = createEmptyBar(1, 4, 8);
    bar2.columns[0]!.chordName = 'Fm9';
    bar2.columns[0]!.notes = [{ ...note(68, 2, 0), tied: true }]; // tied across barline -> keeps G#
    bar2.columns[2]!.notes = [note(68, 2, 0)]; // fresh attack under Fm9 -> Ab
    const { abc: tieAbc } = transcriptionScore({ bars: [bar1, bar2], instrument: 'guitar', capo: 0 });
    const [b1Abc, b2Abc] = tieAbc.split('|');
    expect(b1Abc).toContain("^G'");
    expect(b2Abc).toContain("^G'");
    expect(b2Abc).toContain("_A'");
  });
});

describe('2-voice partitioning and independent voice slicing', () => {
  it('returns false/null for single-voice bars, simultaneous chords, and sequential notes', () => {
    const single = createEmptyBar(0, 4, 8);
    single.columns[0]!.notes.push(note(64, 4, 0));
    single.columns[4]!.notes.push(note(67, 4, 0));
    expect(hasIndependentVoices(single)).toBe(false);
    expect(partitionBarVoices(single)).toBeNull();
    expect(measureVoiceEvents(single)).toBeNull();

    const blockChord = createEmptyBar(0, 4, 8);
    blockChord.columns[0]!.notes.push(
      note(48, 4, 4),
      note(52, 4, 3),
      note(55, 4, 2),
      note(64, 4, 0),
    );
    blockChord.columns[4]!.notes.push(note(53, 4, 3), note(60, 4, 1));
    expect(hasIndependentVoices(blockChord)).toBe(false);
    expect(partitionBarVoices(blockChord)).toBeNull();
    expect(measureVoiceEvents(blockChord)).toBeNull();

    const explicitOnlyV1 = createEmptyBar(0, 4, 8);
    explicitOnlyV1.columns[0]!.notes.push({ ...note(64, 4, 0), voice: 1 });
    explicitOnlyV1.columns[4]!.notes.push({ ...note(67, 4, 0), voice: 1 });
    expect(partitionBarVoices(explicitOnlyV1)).toBeNull();
    expect(measureVoiceEvents(explicitOnlyV1)).toBeNull();
  });

  it('keeps half-note harmony intact in Voice 2 under quarter-note melody (half - half - half - quarter - quarter)', () => {
    const bar = createEmptyBar(0, 4, 8);
    // Beat 1-2: half-note chord (all same span)
    bar.columns[0]!.notes.push(note(48, 4, 4), note(55, 4, 2), note(64, 4, 0));
    // Beat 3-4: Voice 2 half-note chord [4,8) under Voice 1 quarter [4,6) + quarter [6,8)
    bar.columns[4]!.notes.push(note(53, 4, 3), note(57, 4, 2), note(72, 2, 0));
    bar.columns[6]!.notes.push(note(71, 2, 0));

    expect(hasIndependentVoices(bar)).toBe(true);
    const voices = measureVoiceEvents(bar);
    expect(voices).not.toBeNull();
    const v1 = voices!.find(v => v.voice === 1)!.events;
    const v2 = voices!.find(v => v.voice === 2)!.events;

    // Voice 1: half chord at step 0, quarter C5 at step 4, quarter B4 at step 6
    expect(v1.map(e => [e.step, e.units, e.notes.map(n => n.midiNote)])).toEqual([
      [0, 64, [48, 55, 64]],
      [4, 32, [72]],
      [6, 32, [71]],
    ]);
    // Voice 2: single un-fractured half-note chord at step 4; leading half-rest suppressed
    expect(v2.map(e => [e.step, e.units, e.notes.map(n => n.midiNote)])).toEqual([
      [4, 64, [53, 57]],
    ]);
  });

  it('separates walking bass quarters into Voice 2 under a held whole-note melody in Voice 1', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes.push(note(64, 8, 0), note(40, 2, 5));
    bar.columns[2]!.notes.push(note(43, 2, 5));
    bar.columns[4]!.notes.push(note(45, 2, 4));
    bar.columns[6]!.notes.push(note(47, 2, 4));

    const voices = measureVoiceEvents(bar)!;
    expect(voices).toHaveLength(2);
    expect(voices[0]!.events.map(e => [e.step, e.units, e.notes.map(n => n.midiNote)])).toEqual([
      [0, 128, [64]],
    ]);
    expect(voices[1]!.events.map(e => [e.step, e.units, e.notes.map(n => n.midiNote)])).toEqual([
      [0, 32, [40]],
      [2, 32, [43]],
      [4, 32, [45]],
      [6, 32, [47]],
    ]);
  });

  it('respects explicit voice tags and assigns untagged notes to Voice 1 when voice 2 is tagged', () => {
    const bar = createEmptyBar(0, 4, 8);
    // Intentionally put higher note in voice 2 and lower note in voice 1
    bar.columns[0]!.notes.push(
      { ...note(64, 4, 0), voice: 2 },
      { ...note(48, 2, 4), voice: 1 },
    );
    bar.columns[2]!.notes.push(note(52, 2, 3)); // untagged -> Voice 1
    bar.columns[4]!.notes.push({ ...note(67, 4, 0), voice: 2 });

    const voices = measureVoiceEvents(bar)!;
    expect(voices[0]!.events.filter(e => e.notes.length > 0).map(e => [e.step, e.notes[0]!.midiNote])).toEqual([
      [0, 48],
      [2, 52],
    ]);
    expect(voices[1]!.events.map(e => [e.step, e.units, e.notes[0]!.midiNote])).toEqual([
      [0, 64, 64],
      [4, 64, 67],
    ]);
  });

  it('breaks same-pitch unison overlaps by placing the shorter moving note in Voice 1', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.notes.push(
      note(64, 4, 0), // longer held note -> Voice 2
      note(64, 2, 1), // shorter moving note -> Voice 1
    );
    bar.columns[2]!.notes.push(note(62, 2, 1));

    const voices = measureVoiceEvents(bar)!;
    expect(voices[0]!.events.filter(e => e.notes.length > 0).map(e => [e.step, e.units, e.notes[0]!.midiNote])).toEqual([
      [0, 32, 64],
      [2, 32, 62],
    ]);
    expect(voices[1]!.events.map(e => [e.step, e.units, e.notes[0]!.midiNote])).toEqual([
      [0, 64, 64],
    ]);
  });
});
