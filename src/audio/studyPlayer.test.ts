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
