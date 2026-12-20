import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLastScreen, saveLastScreen } from './lastScreen';

const data = { exerciseLibrary: [] };

describe('device-local last screen', () => {
  let saved: string | null;
  beforeEach(() => {
    saved = null;
    vi.stubGlobal('window', { localStorage: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => { saved = value; },
      removeItem: () => { saved = null; },
    } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['/tools?tool=metronome&ref=external', '/tools?tool=metronome'],
    ['/tabs?tab=solo%26intro&view=read', '/tabs?tab=solo%26intro&view=read'],
    ['/workouts?new=1&id=two', '/workouts?id=two'],
    ['/exercises?tab=legato&instrument=bass', '/exercises?tab=legato'],
    ['/exercises?transcription=abc', '/exercises?transcription=abc'],
    ['/exercises?duplicate=abc', '/exercises'],
    ['/exercises?edit=new', '/exercises'],
    ['/chords?sequence=one', '/chords?sequence=one'],
    ['/track-extraction?song=two', '/track-extraction?song=two'],
    ['/settings?token=abc#gemini', '/settings'],
    ['/session/daily', '/'],
    ['/session/song/abc/solo', '/'],
    ['//example.com/tools', '/'],
    ['/removed', '/'],
  ])('keeps only stable selectors from %s on both write and read', (route, target) => {
    saveLastScreen('/statistics');
    saveLastScreen(route);
    expect(saved ?? '/').toBe(target);
    saved = route;
    expect(readLastScreen(data)).toBe(target);
  });

  it('respects the current workspace and avoids automatic audio input on launch', () => {
    saveLastScreen('/jam');
    expect(readLastScreen(data)).toBe('/');
    expect(readLastScreen({ ...data, experimentalAiJam: true })).toBe('/jam');
    for (const tab of ['gallop-sync', 'rhythm', 'caged-shapes', 'scale-heatmap', 'unknown']) {
      saveLastScreen('/exercises?tab=' + tab);
      expect(readLastScreen(data)).toBe('/exercises');
    }
    saveLastScreen('/exercises?tab=custom-1');
    expect(readLastScreen({ exerciseLibrary: [{
      id: 'custom-1', updatedAtIso: '', definition: {
        id: 'custom-1', title: 'Copy', cues: '', trainer: 'gallop-sync', settings: { patternId: 'gallop' },
      },
    }] })).toBe('/exercises');
    saveLastScreen('/exercises?tab=study-guitar-heatmap');
    expect(readLastScreen({ ...data, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }))
      .toBe('/exercises?tab=study-guitar-heatmap');
  });

  it('falls back to Today on first run, after returning home or with storage blocked', () => {
    expect(readLastScreen(data)).toBe('/');
    saveLastScreen('/statistics');
    saveLastScreen('/');
    expect(readLastScreen(data)).toBe('/');
    vi.stubGlobal('window', { get localStorage() { throw new Error('disabled'); } });
    saveLastScreen('/tools');
    expect(readLastScreen(data)).toBe('/');
  });
});
