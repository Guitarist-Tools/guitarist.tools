import { describe, expect, it } from 'vitest';
import { newStudy, studyCollection } from '../domain/studies';
import { blankTab } from '../domain/studyTab';
import { resolveStudy } from '../domain/studyTimeline';
import type { TabNote } from '../domain/tabModel';
import { studyAttackColumn, studyAudioBars } from './studyPlayer';

function phrase() {
  const study = newStudy('guitar');
  study.meters = [study.meters[0]!, study.meters[0]!];
  const tab = blankTab(study, 'Legato');
  return { ...study, tab };
}

function note(fret: number, technique?: TabNote['technique'], stringIndex = 2): TabNote {
  return { fret, technique, stringIndex, midiNote: (stringIndex === 2 ? 55 : 59) + fret, durationSteps: 1 };
}

describe('study TAB attacks', () => {
  it.each(['guitar', 'bass'] as const)('picks the first bar and softens only the slur landings on %s', instrument => {
    const study = studyCollection(instrument, key => key).find(s => s.id.endsWith('-articulation'))!;
    const timeline = resolveStudy(study);
    const attacks = (bar: number) => study.tab!.bars[bar]!.columns.map((_, step) =>
      studyAttackColumn(timeline, bar, step)!.notes[0]!.technique);
    expect(attacks(0)).toEqual(Array(8).fill(undefined));
    expect(attacks(1)).toEqual([undefined, 'h', 'h', 'p', undefined, 'h', 'p', 'p']);
    expect(timeline.tab!.bars[1]!.columns.map(col => col.notes[0]!.technique)).toEqual([
      'h', 'h', 'p', undefined, 'h', 'p', 'p', undefined,
    ]);
  });

  it('allows held subdivisions, but stops at a rest, gap, or intervening string', () => {
    const study = phrase();
    const columns = study.tab.bars[0]!.columns;
    columns[0]!.notes = [{ ...note(5, 'h'), durationSteps: 2 }];
    columns[2]!.notes = [note(7)];
    const attack = () => studyAttackColumn(resolveStudy(study), 0, 2)!.notes[0]!.technique;
    expect(attack()).toBe('h');
    columns[1]!.restDurationSteps = 1;
    expect(attack()).toBeUndefined();
    delete columns[1]!.restDurationSteps;
    columns[1]!.notes = [note(5, 'h', 1)];
    expect(attack()).toBeUndefined();
    columns[1]!.notes = [];
    columns[0]!.notes = [note(5, 'h')];
    expect(attack()).toBeUndefined();
  });

  it('follows the transposed score across a barline and re-picks at the start of every range loop', () => {
    const study = phrase();
    study.rotation = 2;
    study.tab.bars[0]!.columns.at(-1)!.notes = [note(7, 'p')];
    study.tab.bars[1]!.columns[0]!.notes = [note(5, 'h')];
    study.tab.bars[1]!.columns[1]!.notes = [note(7)];
    study.tab.bars[1]!.columns.at(-1)!.notes = [note(8, 'p')];
    const full = resolveStudy(study, 1);
    expect(studyAttackColumn(full, 1, 0)!.notes[0]).toMatchObject({ fret: 7, midiNote: 62, technique: 'p' });
    for (const pass of [0, 1]) {
      const loop = resolveStudy(study, pass, { from: 1, to: 1 });
      expect(studyAttackColumn(loop, 1, 0)!.notes[0]!.technique).toBeUndefined();
      expect(studyAttackColumn(loop, 1, 1)!.notes[0]!.technique).toBe('h');
    }
  });

  it('keeps simultaneous strings independent and respects a new pick or other technique', () => {
    const study = phrase();
    const columns = study.tab.bars[0]!.columns;
    columns[0]!.notes = [note(5, 'h'), note(9, 'p', 1)];
    columns[1]!.notes = [note(7), note(7, undefined, 1)];
    const attacks = () => studyAttackColumn(resolveStudy(study), 0, 1)!.notes.map(n => n.technique);
    expect(attacks()).toEqual(['h', 'p']);
    columns[1]!.pickStroke = 'down';
    expect(attacks()).toEqual([undefined, undefined]);
    delete columns[1]!.pickStroke;
    columns[1]!.notes = [note(7, 'b'), note(7, 'v', 1)];
    expect(attacks()).toEqual(['b', 'v']);
  });
});

it('starts a tie at the loop boundary and stops it at the end without truncating the visible tab', () => {
  const study = phrase();
  const bars = study.tab.bars;
  bars.push({ ...structuredClone(bars[1]!), index: 2 });
  for (const bar of bars) {
    bar.columns[0]!.notes = [{ ...note(5), durationSteps: bar.stepsPerBar, tied: bar.index > 0 }];
  }
  const range = { from: 1, to: 1 };
  for (const pass of [0, 1]) {
    const timeline = resolveStudy(study, pass, range);
    expect(studyAttackColumn(timeline, 1, 0)!.notes[0]!.tied).toBe(false);
    expect(studyAudioBars(timeline.tab!.bars, range).map(b => b.index)).toEqual([0, 1]);
    expect(timeline.tab!.bars).toHaveLength(3);
  }
  expect(studyAttackColumn(resolveStudy(study), 1, 0)!.notes[0]!.tied).toBe(true);
});

it('strips slur-origin markers on a tied loop-start note while keeping its landing slurred', () => {
  const study = phrase();
  const bars = study.tab.bars;
  bars[0]!.columns.at(-1)!.notes = [{ ...note(5), durationSteps: 1 }];
  bars[1]!.columns[0]!.notes = [
    { ...note(5, 'h'), tied: true, durationSteps: 1 },
    { ...note(9, 'v', 1), tied: true, durationSteps: 1 },
  ];
  bars[1]!.columns[1]!.notes = [note(7)];

  const loopTimeline = resolveStudy(study, 0, { from: 1, to: 1 });
  const downbeat = studyAttackColumn(loopTimeline, 1, 0)!.notes;
  expect(downbeat[0]).toMatchObject({ fret: 5, tied: false, technique: undefined });
  expect(downbeat[1]).toMatchObject({ fret: 9, tied: false, technique: 'v' });

  const landing = studyAttackColumn(loopTimeline, 1, 1)!.notes;
  expect(landing[0]).toMatchObject({ fret: 7, technique: 'h' });
});

it('re-attacks a tied note after a sustain-only loop-start bar per string', () => {
  const study = phrase();
  const bars = study.tab.bars;
  bars.push({ ...structuredClone(bars[1]!), index: 2 });
  // Bar 0 attacks both string 2 and string 1.
  bars[0]!.columns[0]!.notes = [
    { ...note(5, undefined, 2), durationSteps: bars[0]!.stepsPerBar * 2 },
    { ...note(7, undefined, 1), durationSteps: bars[0]!.stepsPerBar },
  ];
  // Bar 1 is sustain-only on string 2 (no notes), while string 1 has a fresh attack.
  bars[1]!.columns[0]!.notes = [{ ...note(7, undefined, 1), durationSteps: bars[1]!.stepsPerBar }];
  // Bar 2 ties both strings from earlier bars.
  bars[2]!.columns[0]!.notes = [
    { ...note(5, undefined, 2), tied: true, durationSteps: 2 },
    { ...note(7, undefined, 1), tied: true, durationSteps: 2 },
  ];

  // Looping bars 1..2: string 2 had no prior attack inside the loop -> tied clears to false;
  // string 1 attacked in bar 1 -> stays tied.
  const loopTimeline = resolveStudy(study, 0, { from: 1, to: 2 });
  const bar2Notes = studyAttackColumn(loopTimeline, 2, 0)!.notes;
  expect(bar2Notes[0]).toMatchObject({ stringIndex: 2, fret: 5, tied: false });
  expect(bar2Notes[1]).toMatchObject({ stringIndex: 1, fret: 7, tied: true });

  // Full study (starting at bar 0): both strings attacked before bar 2 -> both stay tied.
  const fullTimeline = resolveStudy(study, 0);
  const fullBar2Notes = studyAttackColumn(fullTimeline, 2, 0)!.notes;
  expect(fullBar2Notes[0]).toMatchObject({ stringIndex: 2, fret: 5, tied: true });
  expect(fullBar2Notes[1]).toMatchObject({ stringIndex: 1, fret: 7, tied: true });
});
