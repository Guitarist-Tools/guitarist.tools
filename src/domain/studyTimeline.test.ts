import { describe, expect, it } from 'vitest';
import { en } from '../i18n/locales/en';
import { isChordShapeValid } from './chordVoicings';
import { studyIcon } from './studyIcons';
import { retuneStudy } from './studyTuning';
import { resolveWorkoutStudy, studyWidget } from './studyWorkouts';
import { getDefaultTuningForStringCount, getTuningConfigByPresetId, setTuningStringMidi } from './tuning';
import { resolveWorkspaceMode } from './modes/specs';
import {
  deleteStudy, duplicateStudy, getStudies, makeMetronome, makeRhythm, mergeStudies, newStudy, normalizeStudies,
  reviseStudy, studyCollection, validateMaterial, validateStudy, type Study,
} from './studies';
import { resolveStudy, selectedTones, studyBarFrames } from './studyTimeline';
import type { TranslateFn } from '../i18n/useI18n';

const t: TranslateFn = key => en[key];
const guitar = studyCollection('guitar',t);
const guide = guitar[1]!;
const legacyComping = studyCollection('guitar', t, 1)[2]!;
const draft: Study = { ...newStudy('guitar'), title: 'Practice', countIn: 0 };

describe('composition model', () => {
  it('plays the built-in studies with either instrument and no trainer, grading or input settings', () => {
    for (const instrument of ['guitar','bass'] as const) {
      const studies = studyCollection(instrument,t);
      expect(studies).toHaveLength(10);
      for (const study of studies) {
        expect(validateStudy(study),study.id).toBe(true);
        expect(validateStudy(JSON.parse(JSON.stringify(study))), study.id).toBe(true);
        expect(resolveStudy(study).duration).toBeGreaterThan(0);
        expect(study).not.toHaveProperty('trainer');
        expect(study).not.toHaveProperty('grading');
      }
      const classic = resolveWorkspaceMode({ instrument, profile: 'classic' });
      expect(getStudies([],classic,t)).toEqual([]);
      const copy = duplicateStudy(studies[0]!, 'Copy');
      const row = reviseStudy(copy);
      expect(getStudies([row],classic,t)).toEqual([row.value]);
      expect(copy.id).not.toEqual(studies[0]!.id);
    }
  });

  it('retains chosen symbols across revisions, copies and JSON restores', () => {
    expect([guitar[0]!, guitar[2]!, guitar[3]!].map(studyIcon)).toEqual(['mist', 'key_visualizer', 'graph_3']);
    expect(studyIcon(guide)).toBe('piano');
    const copy = duplicateStudy({ ...guide, icon: 'tactic' as const }, 'Counterpoint');
    const restored = normalizeStudies(JSON.parse(JSON.stringify([reviseStudy(copy)])));
    expect(restored[0]?.value).toMatchObject({ icon: 'tactic' });
    expect(validateStudy({ ...copy, icon: 'unknown' })).toBe(false);
    expect(studyIcon({ ...copy, icon: undefined })).toBe('piano');
  });

  it('preserves the original comping revision for detached workouts', () => {
    expect(guitar[2]!.id).toBe(legacyComping.id);
    expect(guitar[2]!.revision).not.toBe(legacyComping.revision);
    expect(resolveWorkoutStudy(studyWidget(legacyComping), [], t)).toEqual(legacyComping);
  });

  it('keeps string selections, retunes TAB pitches locally and refuses to drop notes', () => {
    const custom = setTuningStringMidi(guide.tuning, 1, 58);
    const tuned = retuneStudy(guide, custom)!;
    expect(tuned.strings).toEqual([2,3,4]);
    expect(tuned.harmony?.sequence.tuning).toEqual(custom);
    expect(tuned.harmony?.sequence.chords).toEqual(guide.harmony!.sequence.chords);
    const tab = guitar[4]!;
    const local = retuneStudy(tab, setTuningStringMidi(tab.tuning, 2, 54))!;
    expect(local.tab!.bars[0]!.columns[0]!.notes[0]).toMatchObject({ fret:5, midiNote:59 });
    expect(tab.tab!.bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(60);
    const seven = retuneStudy(tab, getDefaultTuningForStringCount(7))!;
    expect(seven.strings).toEqual([1,2,3,4,5,6,7]);
    seven.tab!.bars[0]!.columns[0]!.notes[0]!.stringIndex = 6;
    expect(retuneStudy(seven, tab.tuning)).toBeUndefined();
  });

  it('preserves each voicing when a new exercise inherits an extended tuning', () => {
    const original = guitar.find(s => s.id.endsWith('-giant-steps'))!;
    const extended = retuneStudy(original, getDefaultTuningForStringCount(7))!;
    expect(extended.harmony!.sequence.chords.map(c => c.frets))
      .toEqual(original.harmony!.sequence.chords.map(c => [...c.frets!, null]));
    expect(validateStudy(extended)).toBe(true);
  });

  it.each(['6-eb-standard', '7-bb-standard', '6-bass-standard', '5-bass-tenor'])(
    'keeps the original Giant Steps lines in %s', preset => {
      const tuning = getTuningConfigByPresetId(preset)!;
      const original = studyCollection(tuning.instrument ?? 'guitar', t).find(s => s.id.endsWith('-giant-steps'))!;
      const local = retuneStudy(original, tuning)!;
      expect(validateStudy(local)).toBe(true);
      expect(resolveStudy(local).chords.map(c => c.pitches)).toEqual(resolveStudy(original).chords.map(c => c.pitches));
    });

  it('pins the old material, preserves both offline branches and restores the built-in on reset', () => {
    const a = reviseStudy(makeRhythm(draft,'Pulse'));
    if (a.value?.kind !== 'rhythm') throw Error();
    const rev = reviseStudy({ ...guide, rhythm: a.value });
    const b = reviseStudy({ ...a.value,title:'Edited' }, [a]);
    const c = { ...reviseStudy({ ...a.value,title:'Other' }, [a]), updatedAtIso: b.updatedAtIso };
    const history = mergeStudies([b,a], [c,rev]);
    expect(history).toEqual(mergeStudies([c,rev],[a,b]));
    const deleted = deleteStudy(a.id,history);
    const restored = normalizeStudies(JSON.parse(JSON.stringify([...history,deleted,deleteStudy(guide.id, history)])));
    expect(restored).toHaveLength(6);
    expect(restored.find(r => r.revision === rev.revision)?.value).toMatchObject({ rhythm:a.value });
    expect(getStudies(restored,resolveWorkspaceMode({ instrument:'guitar', profile:'advanced' }),t)).toEqual(guitar);
    expect(normalizeStudies([null, {}, { ...a,value: { ...a.value, steps: [{duration:[1,0]}] } }])).toEqual([]);
  });

  it('distinguishes local changes from a saved pin without losing the update link', () => {
    const source = reviseStudy(makeRhythm(draft, 'Pulse'));
    if (source.value?.kind !== 'rhythm') throw Error();
    const edited = reviseStudy({ ...draft, rhythm: { ...source.value, steps: source.value.steps.slice(0, 5) } }, [source]);
    if (edited.value?.kind !== 'study') throw Error();
    const local = edited.value.rhythm!;
    expect(local.revision).not.toBe(source.revision);
    expect(local.basedOnRevision).toBe(source.revision);
    expect(source.value.steps).toHaveLength(8);
    const rename = reviseStudy({ ...edited.value, title: 'New title' }, [edited, source]);
    expect(rename.value).toMatchObject({ rhythm: local });
    expect(reviseStudy(local, [edited,source]).value).not.toHaveProperty('basedOnRevision');
  });

  it('rejects malformed fractions, empty cycles, broken tab indexes and invalid groups', () => {
    expect(validateMaterial({ ...guide.rhythm, steps: [] })).toBe(false);
    expect(validateMaterial({ ...guide.rhythm, steps: [{action:'play',duration:[1,-8]}] })).toBe(false);
    expect(validateStudy({ ...guide, beat: [0,4] })).toBe(false);
    expect(validateStudy({ ...guide, beat: [128,1] })).toBe(false);
    expect(validateStudy({ ...guide, meters: [{ beats:128,unit:1,groups:[128] }],
      rhythm:makeRhythm(draft,'Fast',1,[1,960]), harmony: { ...guide.harmony!,durations:[[128,1],[128,1],[128,1]] } })).toBe(false);
    expect(validateStudy({ ...guide, meters: [{beats:7,unit:8,groups:[3,2]}] })).toBe(false);
    const tab = structuredClone(guitar[4]!.tab!);
    tab.bars[0]!.columns[0]!.notes[0]!.stringIndex = 10;
    expect(validateMaterial(tab)).toBe(false);
  });
});

describe('exercise tempo ramp', () => {
  const ramp = { startBpm: 60, targetBpm: 120, stepBpm: 7, every: 4, unit: 'bars' as const };
  const metronome = { ...makeMetronome('guitar', 'Ramp', 'woodblock'), ramp };

  it('aligns grouped clicks and sustained backing across mixed meters and tempo changes', () => {
    const pattern = { ...metronome, ramp: { ...ramp, every: 1, stepBpm: 60 } };
    const rhythm = makeRhythm(draft, 'Hold', 8, [1, 8]);
    rhythm.steps[7]!.action = 'tie';
    const pass = resolveStudy({ ...draft, bpm: 60, rhythm, metronome: pattern, meters: [
      { beats: 7, unit: 8, groups: [3, 2, 2] }, { beats: 5, unit: 8, groups: [3, 2] },
    ] });
    const frames = pass.bars.flatMap((_, i) => studyBarFrames(pass, i, pattern));
    expect(frames.filter(f => f.click === 2).map(f => f.at)).toEqual(
      [0, 1.5, 2.5, 3.5, 4.25].map(t => expect.closeTo(t, 9)));
    expect(frames.find(f => f.pulse === 6)?.duration).toBeCloseTo(.75);
    expect(frames.find(f => f.bar === 1 && f.attack)?.duration).toBeCloseTo(.25);
    expect(pass.duration).toBeCloseTo(4.75);
  });

  it('uses the next pass tempo for a tie over the loop boundary', () => {
    const rhythm = makeRhythm(draft, 'Hold', 4, [1, 4]);
    rhythm.steps[0]!.action = 'tie';
    const pattern = { ...metronome, ramp: { ...ramp, every: 1, stepBpm: 60 } };
    const score = { ...draft, bpm: 60, rhythm, metronome: pattern };
    expect(resolveStudy(score).frames.at(-1)?.duration).toBeCloseTo(1.5);
    expect(resolveStudy(score, 1).frames.at(-1)?.duration).toBeCloseTo(1);
  });
});

describe('one transport for composition and playback', () => {
  it.each(['guitar', 'bass'] as const)('uses compound beats and correctly spelled scales on %s', instrument => {
    const studies = studyCollection(instrument, t);
    expect(studies[0]!.meters[0]).toEqual({ beats:9, unit:8, groups:[2,2,2,3] });
    const comping = resolveStudy(studies[2]!);
    expect(comping.duration).toBeCloseTo(10);
    expect(comping.chords.map(c => c.chord.rootPc)).toEqual([0,5,10]);
    expect(studies[2]!.meters[0]).toEqual({ beats:12, unit:8, groups:[3,3,3,3] });
    expect(resolveStudy(studies[3]!).scale.collection.displayTitle).toBe('B♭ Melodic Minor');
    expect(resolveStudy(studies[5]!).scale.collection.displayTitle).toBe('E♭ Lydian');
  });

  it.each(['guitar', 'bass'] as const)('cuts the 17-step figure at the eighth bar on %s', instrument => {
    const study = studyCollection(instrument, t).find(s => s.id.endsWith('-meshuggah'))!;
    const pass = resolveStudy(study);
    expect(pass.duration).toBeCloseTo(32 * 60 / 88);
    expect(pass.frames.filter(f => f.click)).toHaveLength(32);
    expect(pass.frames.filter(f => f.click === 2)).toHaveLength(8);
    const columns = pass.tab!.bars.flatMap(bar => bar.columns);
    expect(columns).toHaveLength(128);
    expect(columns.flatMap((c, i) => c.notes[0]?.accent ? [i] : [])).toEqual([0,17,34,51,68,85,102,119]);
    expect(columns.every(c => c.notes.length === 1 || c.restDurationSteps === 1)).toBe(true);
    expect(columns[0]).toMatchObject({ isPalmMuted:true, notes:[{ midiNote:study.tuning.midiNotes.at(-1) }] });
    expect(columns.at(-1)!.notes[0]?.stringIndex).toBe(study.tuning.stringCount - 2);
    expect(resolveStudy(study, 1).tab!.bars[0]!.columns[0]).toEqual(columns[0]);
    expect(resolveStudy(study, 0, { from:3, to:4 }).duration).toBeCloseTo(8 * 60 / 88);
  });

  it.each(['guitar', 'bass'] as const)('plays five accents across three beats, echoes and changes whole-tone collections on %s', instrument => {
    const study = studyCollection(instrument, t).find(s => s.id.endsWith('-five-against-three'))!;
    const phrase = resolveStudy(study);
    expect(phrase.frames).toHaveLength(15);
    expect(phrase.frames.filter(f => f.click).map(f => f.pulse)).toEqual([0,5,10]);
    expect(phrase.frames.filter(f => f.attack?.accent).map(f => f.pulse)).toEqual([0,3,6,9,12]);
    expect(resolveStudy(study, 1)).toMatchObject({ frames: phrase.frames, response:true, offset:0 });
    const next = resolveStudy(study, 2);
    expect(next.scale.collection.rootPc).toBe(1);
    expect(next.frames.map(f => f.pitches![0])).toEqual(phrase.frames.map(f => f.pitches![0]! + 1));
  });

  it.each(['guitar', 'bass'] as const)('loops the 16-bar Giant Steps form with playable spread grips on %s', instrument => {
    const study = studyCollection(instrument, t).find(s => s.id.endsWith('-giant-steps'))!;
    const pass = resolveStudy(study);
    expect(pass.bars).toHaveLength(16);
    expect(pass.duration).toBeCloseTo(64 * 60 / 84);
    expect(pass.chords).toHaveLength(26);
    expect(pass.frames.filter(f => f.change !== undefined)).toHaveLength(26);
    expect(resolveStudy(study, 1).chords).toEqual(pass.chords);
    for (const { chord, frets, pitches } of pass.chords) {
      expect(chord.spacing).toBe('spread');
      expect(Math.max(...pitches) - Math.min(...pitches)).toBeGreaterThan(12);
      expect(isChordShapeValid(chord, study.tuning, { frets: frets! }, 24)).toBe(true);
    }
    if (instrument === 'guitar') {
      expect(pass.chords.slice(0,5).map(c => Math.max(...c.pitches))).toEqual([70,69,67,68,70]);
      const tonics = pass.chords.filter(c => c.chord.rootPc === 11);
      expect(new Set(tonics.map(c => c.frets!.join(','))).size).toBe(3);
    }
  });

  it('resolves independent 7/8 changes, guide tones, clicks and key rotation', () => {
    const first = resolveStudy(guide);
    expect(first.duration).toBeCloseTo(5.25);
    expect(first.frames.filter(f => f.change !== undefined).map(f => f.at)).toEqual([0,2.625,3.75]);
    expect(first.frames.filter(f => f.click === 2).map(f => f.beat)).toEqual([0,3,5,0,3,5]);
    expect(first.chords.map(c => selectedTones(guide,c.chord))).toEqual([[5,0],[11,5],[4,11]]);
    expect(first.scale.allowed(0,5)).toBe(false);
    expect(first.scale.allowed(1,5)).toBe(true);
    expect(first.scale.allowed(3,13)).toBe(false);
    expect(resolveStudy(guide,1).chords.map(c => c.symbol)).toEqual(['Gm7','C7','Fmaj7']);
    expect(resolveStudy({ ...guide,repeats:2 },1).offset).toBe(0);
    expect(resolveStudy({ ...guide,beat:[1,8] }).duration).toBeCloseTo(10.5);
  });

  it('plays ties once, carries a five-step phrase across barlines and gives an exact echo', () => {
    const rhythm = makeRhythm(draft,'Tuplets',5,[1,12]);
    rhythm.steps[0] = {action:'play', duration:[1,12], direction:'up', accent:true};
    rhythm.steps[1] = {action:'tie', duration:[1,12]};
    const study = { ...draft,rhythm,bpm:60,echo:true };
    const first = resolveStudy(study);
    expect(first.frames[0]?.duration).toBeCloseTo(2/3);
    expect(first.frames[0]).toMatchObject({ pulse:0, attack:{ direction:'up', accent:true } });
    expect(first.frames[1]?.attack).toBeUndefined();
    expect(resolveStudy(study,1)).toMatchObject({response:true,frames:first.frames});
    expect(resolveStudy(study,2).frames[0]?.pulse).toBe(2);
    expect(resolveStudy({ ...study,displacement:1 }).frames[0]?.pulse).toBe(4);
  });

  it('moves the whole shape by an octave if transposition would leave the neck', () => {
    const study = structuredClone(guitar[4]!);
    const note = study.tab!.bars[0]!.columns[0]!.notes[0]!;
    note.midiNote -= note.fret;
    note.fret = 0;
    const shifted = resolveStudy({ ...study, transpose:-2 }).tab!.bars[0]!.columns;
    expect(shifted[0]!.notes[0]).toMatchObject({ fret:10, midiNote:note.midiNote+10 });
    expect(shifted[1]!.notes[0]!.fret).toBe(17);
    expect(note.fret).toBe(0);
    const grips = resolveStudy({ ...legacyComping, transpose:-6 }).chords;
    expect(grips[0]!.frets).toEqual([null,12,11,13,11,null]);
    expect(grips[0]!.pitches).toEqual([71,66,63,56]);
  });

  it('preserves exact voicings and TAB tempo and meter changes inside a range', () => {
    expect(resolveStudy(legacyComping).chords[0]?.pitches).toEqual([65,60,57,50]);
    const tab = guitar[4]!.tab!;
    const bars = Array.from({length:17}, (_,index) => ({...tab.bars[0]!,index,
      beats:index===16?5:4, beatType:index===16?8 as const:4 as const, bpm:index===10?160:undefined}));
    const playback = resolveStudy({ ...draft,tab:{ ...tab,bars } },0,{from:15,to:16});
    expect(playback.duration).toBeCloseTo(2.4375);
    expect(playback.frames.filter(f => f.column !== undefined)).toHaveLength(16);
    expect(playback.bars[0]?.index).toBe(15);
  });
});
