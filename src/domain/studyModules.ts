import { newStudy, type Material, type Study, type View } from './studies';

type ModuleKind = Material['kind'];
export type ViewChoices = Partial<Record<View, boolean>>;
export const moduleLabels = {
  rhythm: 'tabs.rhythm', harmony: 'exercises.library.progression', melody: 'study.melody',
  scale: 'tools.scaleExplorer', tab: 'tabs.title', metronome: 'tools.metronome',
  song: 'stats.source.song',
} as const satisfies Record<ModuleKind, string>;
export const moduleKinds = Object.keys(moduleLabels) as ModuleKind[];
export const moduleViews: Partial<Record<ModuleKind, View>> = {
  rhythm: 'grid', harmony: 'chart', tab: 'tab', melody: 'fretboard', scale: 'fretboard',
};

// A shared view has one switch, in the first applicable module.
const viewModules: Record<View, ModuleKind[]> = {
  chart: ['harmony'], tab: ['tab'], grid: ['rhythm', 'melody', 'tab'], fretboard: ['scale', 'melody', 'harmony'],
};

export function viewOwner(study: Pick<Study, ModuleKind>, view: View) {
  return viewModules[view].find(kind => study[kind]);
}

/** Existing exercises and templates already have a choice for every available view. */
export function savedViewChoices(study: Study): ViewChoices {
  const choices: ViewChoices = {};
  for (const view of Object.keys(viewModules) as View[]) {
    if (viewOwner(study, view)) choices[view] = study.views.includes(view);
  }
  return choices;
}

/** Return the active views currently applicable to a module, for preserving on a detached draft. */
export function moduleActiveViews(study: Pick<Study, 'views'>, kind: ModuleKind): View[] {
  return study.views.filter(view => viewModules[view].includes(kind));
}

/** An explicit choice applies to every module sharing the view. Only new modules supply defaults. */
export function attachModuleViews(
  study: Pick<Study, ModuleKind | 'views'>,
  kind: ModuleKind,
  choices: ViewChoices,
  restoring = false,
  restoredViews: readonly View[] = [],
): View[] {
  const views = [...study.views];
  for (const view of Object.keys(viewModules) as View[]) {
    if (!viewModules[view].includes(kind) || views.includes(view)) continue;
    const fallback = restoring
      ? restoredViews.includes(view)
      : moduleViews[kind] === view && !moduleKinds.some(k => study[k] && moduleViews[k] === view);
    if (choices[view] ?? fallback) views.push(view);
  }
  return views;
}

// Preserve historical defaults for imported scores, built-ins and migrations.
export function newBlankStudy(...args: Parameters<typeof newStudy>): Study {
  return { ...newStudy(...args), views: [], click: false, countIn: 0 };
}

export function isBlankStudy(study: Study) {
  return !study.views.length && !study.click && !study.countIn && !moduleKinds.some(kind => study[kind]);
}

/** Keep shared views, explicitly enabled standalone fretboard, and unrelated manual selections on removal. */
export function detachModuleViews(
  study: Pick<Study, ModuleKind | 'views'>,
  kind: ModuleKind,
  choices?: ViewChoices,
): View[] {
  return study.views.filter(view =>
    !viewModules[view].includes(kind)
    || viewModules[view].some(k => k !== kind && study[k])
    || (view === 'fretboard' && choices?.fretboard === true),
  );
}
