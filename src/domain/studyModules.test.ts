import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from './chordCatalog';
import { duplicateStudy, makeRhythm, makeSong, materialHeader, reviseStudy, type Study } from './studies';
import { studyIcon } from './studyIcons';
import { validateMaterial, validateStudy } from './studyValidation';
import {
  attachModuleViews, detachModuleViews, isBlankStudy, moduleActiveViews, newBlankStudy, savedViewChoices, viewOwner,
  type ViewChoices,
} from './studyModules';
import { blankTab } from './studyTab';

const blank = newBlankStudy('guitar');
const melody: Study['melody'] = { ...materialHeader('guitar', 'Pattern'), kind: 'melody', mode: 'degrees', values: [1, 3, 5] };
const rhythm = makeRhythm(blank, 'Eighths');
const tab = blankTab(blank, 'Score');
const harmony: Study['harmony'] = {
  ...materialHeader('guitar', 'Changes'),
  kind: 'harmony',
  durations: [[4, 4]],
  sequence: {
    id: 'seq',
    name: 'Changes',
    tuning: blank.tuning,
    key: null,
    chords: [{ id: 'c1', spec: DEFAULT_CHORD_SPEC, frets: null, overlay: null }],
  },
};

describe('exercise module displays', () => {
  it('gives one module the grid switch and retains the grid until its last owner leaves', () => {
    const study: Study = { ...blank, rhythm, melody, tab, views: ['grid', 'tab'] };
    expect(viewOwner(study, 'grid')).toBe('rhythm');
    expect(detachModuleViews(study, 'rhythm')).toEqual(['grid', 'tab']);
    const withoutRhythm = { ...study, rhythm: undefined };
    expect(viewOwner(withoutRhythm, 'grid')).toBe('melody');
    expect(detachModuleViews(withoutRhythm, 'melody')).toEqual(['grid', 'tab']);
    const onlyTab = { ...withoutRhythm, melody: undefined };
    expect(viewOwner(onlyTab, 'grid')).toBe('tab');
    expect(detachModuleViews(onlyTab, 'tab')).toEqual([]);
  });

  it('uses defaults for a new module and respects hidden views from a saved exercise', () => {
    const saved: Study = { ...blank, melody, views: ['fretboard'] };
    expect(attachModuleViews(saved, 'rhythm', {})).toEqual(['fretboard', 'grid']);
    expect(attachModuleViews(saved, 'rhythm', savedViewChoices(saved))).toEqual(['fretboard']);
    expect(attachModuleViews(blank, 'melody', { grid: true, fretboard: false }, true)).toEqual(['grid']);
    expect(attachModuleViews(blank, 'melody', {}, true)).toEqual([]);
  });

  it('does not pollute choices when detaching default views before attaching another module', () => {
    const choices: ViewChoices = {};
    const withRhythm: Study = { ...blank, rhythm, views: attachModuleViews(blank, 'rhythm', choices) };
    expect(withRhythm.views).toEqual(['grid']);
    const savedRhythmViews = moduleActiveViews(withRhythm, 'rhythm');
    const afterRhythmRemoved: Study = {
      ...withRhythm,
      rhythm: undefined,
      views: detachModuleViews(withRhythm, 'rhythm', choices),
    };
    expect(afterRhythmRemoved.views).toEqual([]);
    expect(attachModuleViews(afterRhythmRemoved, 'melody', choices)).toEqual(['fretboard']);
    expect(attachModuleViews(afterRhythmRemoved, 'tab', choices)).toEqual(['tab']);
    expect(attachModuleViews(afterRhythmRemoved, 'rhythm', choices, true, savedRhythmViews)).toEqual(['grid']);
    expect(attachModuleViews(afterRhythmRemoved, 'rhythm', { grid: false }, true, savedRhythmViews)).toEqual([]);

    const withMelody: Study = { ...blank, melody, views: attachModuleViews(blank, 'melody', choices) };
    expect(withMelody.views).toEqual(['fretboard']);
    const afterMelodyRemoved: Study = {
      ...withMelody,
      melody: undefined,
      views: detachModuleViews(withMelody, 'melody', choices),
    };
    expect(afterMelodyRemoved.views).toEqual([]);
    expect(attachModuleViews(afterMelodyRemoved, 'harmony', choices)).toEqual(['chart']);
  });

  it('keeps an explicitly enabled standalone fretboard when a module is detached', () => {
    const choices: ViewChoices = { fretboard: true };
    const withMelody: Study = { ...blank, melody, views: ['fretboard'] };
    expect(detachModuleViews(withMelody, 'melody', choices)).toEqual(['fretboard']);
    const withHarmony: Study = { ...blank, harmony, views: ['chart', 'fretboard'] };
    expect(detachModuleViews(withHarmony, 'harmony', choices)).toEqual(['fretboard']);
  });

  it('validates, versions, duplicates, and classifies SongMaterial studies', () => {
    const song = {
      ...makeSong('guitar', 'Hangar 18'),
      trackJobId: 'job-123',
      strictTrackJobId: true,
      songTitle: 'Hangar 18',
      artist: 'Megadeth',
      sourceBpm: 132,
      playbackRate: 0.75,
      sectionQuery: 'Solo',
      sectionRange: { startTime: 10, endTime: 42 },
      autoLoop: true,
      autoCountIn: true,
    };
    expect(validateMaterial(song)).toBe(true);
    expect(validateMaterial({ ...song, playbackRate: 5 })).toBe(false);
    expect(validateMaterial({ ...song, sectionRange: { startTime: 42, endTime: 10 } })).toBe(false);

    const study: Study = { ...blank, title: 'Solo Practice', song };
    expect(validateStudy(study)).toBe(true);
    expect(isBlankStudy(study)).toBe(false);
    expect(studyIcon(study)).toBe('album');

    const revised = reviseStudy(study, []);
    expect(revised.value?.kind).toBe('study');
    const copy = duplicateStudy(revised.value as Study, 'Solo Practice Copy');
    expect(copy.song?.revision).toBe(`${song.id}-v1`);
    expect(copy.song?.trackJobId).toBe('job-123');
  });
});
