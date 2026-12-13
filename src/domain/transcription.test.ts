import { describe, expect, it } from 'vitest';
import { createInitialPracticeData } from '../state/storage';
import { isTranscriptionSource } from '../tracks/transcriptionAudio';
import { parseBackup, serializeBackup } from './backup';
import { reviseStudy, validateStudy } from './studies';
import { createEmptyBar } from './tabBuilder';
import { exportTabDocumentToMusicXml } from './tabExporters';
import { DEFAULT_BASS_TUNING_CONFIG } from './tuning';
import {
  audition, barTimes, clipProject, completion, fillGaps, fitsClip, newTranscription, nextPassage, passageDocument,
  passageStudy, resizePassage, scoreCursor, validProject,
} from './transcription';

const project = () => newTranscription(
  {kind:'wav', name:'Slide.wav', id:'wav-test'}, 12, 'bass', DEFAULT_BASS_TUNING_CONFIG, 120,
);

describe('transcription', () => {
  it('counts the union of manually completed passages, even after a backward seek', () => {
    const p = project();
    const first = p.passages[0]!;
    const second = nextPassage(first, p.duration);
    expect(second).toMatchObject({start:4, end:8, complete:false});
    expect(second.tab.id).not.toEqual(first.tab.id);
    expect(second.tab.tuning).toEqual(DEFAULT_BASS_TUNING_CONFIG);
    p.passages = [second, {...first, start:3, end:7, complete:true}, {...first, complete:true},
      {...first, start:10, end:12, complete:true}];
    expect(completion(p)).toBe(.75);
    second.complete = true;
    expect(completion(p)).toBeCloseTo(10/12);
  });

  it('interpolates mixed meters and tempo changes between anchors, independent of playback speed', () => {
    const row = project().passages[0]!;
    row.start = 1;
    row.end = 10;
    row.tab.bars = [createEmptyBar(0), {...createEmptyBar(1, 7, 14), beatType:8},
      createEmptyBar(2, 3, 12, {bpm:60}), createEmptyBar(3, 2, 8)];
    row.anchors = {2:6};
    const times = barTimes(row);
    expect(times).toEqual([1, 1 + 5 * (8/15), 6, 8.4, 10]);
    expect(scoreCursor(row.tab, times, 6)).toEqual({bar:2, step:0});
    expect(scoreCursor(row.tab, times, 10)).toEqual({bar:3, step:7});
    expect(scoreCursor(row.tab, times, 0).bar).toBe(-1);
    const draft = audition(row.tab, row.tab.bars, times);
    expect(draft.bpm).toBe(90);
    expect(draft.bars.map(b => b.bpm)).toEqual([undefined,undefined,75,undefined]);
    expect(row.tab.bars[2]!.bpm).toBe(60);
  });

  it('fits a long loop without losing notes, bar marks or pinned times when shortened', () => {
    const row = project().passages[0]!;
    row.tab = resizePassage(row, 17);
    expect(row.tab.bars).toHaveLength(17);
    row.anchors = {2:2};
    row.tab.bars[3]!.columns[0]!.annotation = 'ring';
    row.tab.bars[4]!.columns[1]!.notes = [{stringIndex:0, fret:5, midiNote:48}];
    expect(resizePassage(row, 4)).toBe(row.tab);
    row.tab.bars[4]!.columns[1]!.notes = [];
    expect(resizePassage(row, 3)).toBe(row.tab);
    row.tab = resizePassage(row, 4);
    expect(row.tab.bars).toHaveLength(4);
    delete row.tab.bars[3]!.columns[0]!.annotation;
    expect(resizePassage(row, 2)).toBe(row.tab);
    expect(resizePassage(row, 3).bars).toHaveLength(3);
    const fresh = nextPassage(row, 12, 1.25);
    expect(fresh).toMatchObject({start:1.25, end:5.25, anchors:{}});
  });

  it('returns to the selected grid step after seeking within an anchored bar', () => {
    const passage = project().passages[0]!;
    passage.start = 1;
    passage.anchors = {1:2.35};
    const times = barTimes(passage);
    const count = passage.tab.bars[0]!.stepsPerBar;
    for (let step = 1; step < count; step++) {
      const seek = times[0]! + step / count * (times[1]! - times[0]!);
      expect(scoreCursor(passage.tab, times, seek)).toEqual({bar:0, step});
      expect(scoreCursor(passage.tab, times, seek - 0.000001)).toEqual({bar:0, step:step-1});
    }
  });

  it('never replaces an attack, sustain or explicit rest when applying a corrected suggestion', () => {
    const {tab} = project().passages[0]!;
    const cols = tab.bars[0]!.columns;
    cols[0]!.notes = [{stringIndex:0, fret:5, midiNote:48, durationSteps:3}];
    cols[4]!.restDurationSteps = 2;
    cols[6]!.annotation = 'keep';
    const original = structuredClone(tab);
    const guess = createEmptyBar(0);
    for (const step of [0,1,3,4,5,6]) {
      guess.columns[step]!.notes = [{stringIndex:0, fret:7, midiNote:50, durationSteps:3}];
    }
    guess.columns[6]!.isPalmMuted = true;
    guess.columns[6]!.pickStroke = 'down';
    guess.columns[6]!.annotation = 'suggestion';
    guess.columns[9]!.restDurationSteps = 7;
    const updated = fillGaps(tab, [guess]);
    expect(updated.bars[0]!.columns.map(c => c.notes[0]?.fret).slice(0,7))
      .toEqual([5, undefined, undefined, 7, undefined, undefined, 7]);
    expect(updated.bars[0]!.columns[3]!.notes[0]!.durationSteps).toBe(1);
    expect(updated.bars[0]!.columns[4]!.restDurationSteps).toBe(2);
    expect(updated.bars[0]!.columns[6]).toMatchObject({annotation:'keep', isPalmMuted:true, pickStroke:'down'});
    expect(updated.bars[0]!.columns[9]!.restDurationSteps).toBe(7);
    expect(updated.bars[1]).toBe(tab.bars[1]);
    expect(tab).toEqual(original);
  });

  it('round-trips a project without audio and saves independent documents and exercises', () => {
    const p = project();
    const first = p.passages[0]!;
    first.tab.capo = 1;
    first.anchors = {1:1.95};
    first.complete = true;
    first.name = 'Opening riff';
    p.markers = [{id:'marker-1', label:'Solo', time:7, color:'accent'}];
    p.position = 2.8;
    p.speed = .5;
    const practice = createInitialPracticeData();
    const json = serializeBackup(practice, {version:1, folders:[], tabs:[], transcriptions:[p]});
    const backup = parseBackup(json, practice);
    expect(backup.ok && backup.tabLibrary?.transcriptions).toEqual([p]);
    expect(validProject(p, isTranscriptionSource)).toBe(true);
    const exercise = passageStudy(first.tab);
    expect(validateStudy(exercise)).toBe(true);
    const row = reviseStudy(exercise);
    const doc = passageDocument(first.tab);
    expect(doc.role).toBe('bass');
    expect(exportTabDocumentToMusicXml(doc)).toContain('<capo>1</capo>');
    first.tab.bars[0]!.columns[0]!.restDurationSteps = 8;
    expect(doc.bars[0]!.columns[0]!.restDurationSteps).toBeUndefined();
    expect(row.value?.kind === 'study' && row.value.tab?.bars[0]!.columns[0]!.restDurationSteps).toBeUndefined();
  });

  it('rejects invalid anchors, source references and playback values on restore', () => {
    const p = project();
    for (const patch of [{position:Infinity}, {speed:0}, {active:-1}, {source:{kind:'wav'}}, {duration:1},
      {markers:[{id:'m', label:'Solo', time:13, color:'accent'}]}, {passages:[{...p.passages[0],name:42}]}]) {
      expect(validProject({...p,...patch}, isTranscriptionSource)).toBe(false);
    }
    for (const anchors of [{1:4}, {1:-1}, {0:2}, {2:3}, {1:NaN}]) {
      expect(validProject({...p, passages:[{...p.passages[0], anchors}]}, isTranscriptionSource)).toBe(false);
    }
  });

  it('rebases every location on replace and guards outlying markers even without other passages', () => {
    const p = project();
    const row = p.passages[0]!;
    Object.assign(row,{name:'Solo', start:4, end:8, anchors:{1:6.25}, complete:true});
    p.speed = .25;
    p.markers = [{id:'m1',time:5.5,label:'Slide',color:'info'}, {id:'m2',time:11,label:'Ending',color:'accent'}];
    const source = {kind:'wav' as const, id:'wav-2',name:'Solo-clip.wav'};
    expect(fitsClip(p,3,10)).toBe(false);
    expect(() => clipProject(p,source,3,10,false,p.title)).toThrow();
    const copy = clipProject(p,source,3,10,true,'Solo');
    expect(copy.id).not.toBe(p.id);
    expect(copy.markers).toEqual([{...p.markers[0],time:2.5}]);
    expect(copy.passages[0]!.tab).not.toBe(row.tab);
    expect(row.start).toBe(4);
    p.passages.push(nextPassage(row,p.duration));
    const replaced = clipProject(p,source,3,12,false,p.title);
    expect(replaced).toMatchObject({id:p.id, duration:9, position:1,speed:.25,loop:true});
    expect(replaced.passages).toMatchObject([
      {id:row.id, name:'Solo', start:1, end:5, anchors:{1:3.25}, complete:true},
      {start:5,end:9},
    ]);
    expect(replaced.markers?.map(m => m.time)).toEqual([2.5,8]);
    expect(validProject(replaced,isTranscriptionSource)).toBe(true);
  });

  it('keeps a frame-aligned 250 ms clip valid despite rounding when subtracting its edges', () => {
    const p = project();
    const start = 4410 / 44100;
    const end = 15435 / 44100;
    Object.assign(p.passages[0]!, {start, end});
    p.markers = [{id:'end', time:end, label:'End', color:'accent'}];
    const clip = clipProject(p, {kind:'wav', id:'wav-2', name:'Clip.wav'}, start, end, false, p.title);
    expect(clip.duration).toBe(0.25);
    expect(clip.passages[0]).toMatchObject({start:0, end:clip.duration});
    expect(clip.markers?.[0]?.time).toBe(clip.duration);
    expect(validProject(clip, isTranscriptionSource)).toBe(true);
  });

  it('does not inherit bpm onto appended bars in resizePassage so trailing empty bars can shrink back', () => {
    const row = project().passages[0]!;
    row.tab.bars[row.tab.bars.length - 1]!.bpm = 96;
    const expanded = resizePassage(row, 5);
    expect(expanded.bars).toHaveLength(5);
    expect(expanded.bars[1]!.bpm).toBe(96);
    expect(expanded.bars.slice(2).map(bar => bar.bpm)).toEqual([undefined, undefined, undefined]);

    const shrunk = resizePassage({ ...row, tab: expanded }, 2);
    expect(shrunk.bars).toHaveLength(2);
    expect(shrunk.bars[1]!.bpm).toBe(96);
  });
});
