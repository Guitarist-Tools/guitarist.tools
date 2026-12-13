import { parseOnly } from 'abcjs';
import { describe, expect, it } from 'vitest';
import { toggleTripletNotes } from './tabAuthoringOps';
import { createEmptyBar } from './tabBuilder';
import type { TabBar, TabNote } from './tabModel';
import { transcriptionScore } from './transcriptionScore';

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
});
