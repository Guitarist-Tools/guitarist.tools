import { describe, expect, it } from 'vitest';
import { makeRhythm, materialHeader, type Study } from './studies';
import { attachModuleViews, detachModuleViews, newBlankStudy, savedViewChoices, viewOwner } from './studyModules';
import { blankTab } from './studyTab';

const blank = newBlankStudy('guitar');
const melody: Study['melody'] = { ...materialHeader('guitar', 'Pattern'), kind: 'melody', mode: 'degrees', values: [1, 3, 5] };
const rhythm = makeRhythm(blank, 'Eighths');
const tab = blankTab(blank, 'Score');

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
});
