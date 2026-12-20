import { parsePath } from 'react-router-dom';
import { knownExerciseTab } from '../domain/exercisesCatalog';
import { parseToolParam, SCALE_EXPLORER_NAV_TO } from '../domain/toolsNav';
import type { PracticeData } from '../domain/types';

const STORAGE_KEY = 'guitarist_tools_last_screen';

// Keep screen selections local to this device. Never replay actions such as
// creating a workout, changing instruments, or starting a timed session.
const SCREENS = new Map<string, readonly string[]>([
  ['/exercises', ['tab', 'edit', 'transcription']],
  ['/workouts', ['id']],
  ['/tabs', ['tab', 'view']],
  ['/statistics', []],
  ['/rig-builder', []],
  ['/track-extraction', ['song', 'view', 'filter']],
  ['/jam', []],
  ['/tools', ['tool']],
  [SCALE_EXPLORER_NAV_TO, []],
  ['/chords', ['sequence']],
  ['/settings', []],
]);

type ScreenData = Pick<PracticeData, 'exerciseLibrary' | 'workspaceMode' | 'experimentalAiJam'>;

function screenPath(route: string, data?: ScreenData): string {
  const { pathname = '/', search } = parsePath(route);
  const keys = SCREENS.get(pathname);
  if (!keys || (pathname === '/jam' && data && !data.experimentalAiJam)) return '/';

  const params = new URLSearchParams(search);
  const saved = new URLSearchParams();
  for (const key of keys) {
    const value = params.get(key);
    if (value === null || (key === 'edit' && value === 'new')) continue;
    if (key === 'tool' && !parseToolParam(value)) continue;
    saved.set(key, value);
  }
  if (pathname === '/exercises' && data) {
    // These Classic trainers connect the input on mount. Reopen the library
    // instead of turning on the mic, including for personal copies.
    const tab = saved.get('tab');
    if (tab && data.workspaceMode?.profile !== 'advanced' && !tab.startsWith('study-')) {
      const trainer = tab.startsWith('custom-')
        ? data.exerciseLibrary.find(row => row.id === tab)?.definition?.trainer
        : knownExerciseTab(tab) ?? 'gallop-sync';
      if (trainer === 'gallop-sync' || trainer === 'caged-shapes' || trainer === 'classic-heatmap' ||
          (trainer === 'scale-heatmap' && data.workspaceMode?.instrument !== 'bass')) {
        saved.delete('tab');
      }
    }
  }
  return saved.size ? pathname + '?' + saved.toString() : pathname;
}

export function readLastScreen(data: ScreenData): string {
  try {
    return screenPath(window.localStorage.getItem(STORAGE_KEY) ?? '/', data);
  } catch {
    return '/';
  }
}

export function saveLastScreen(route: string): void {
  try {
    const screen = screenPath(route);
    if (screen === '/') window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, screen);
  } catch {
    // Storage can be unavailable. Navigation must keep working.
  }
}
