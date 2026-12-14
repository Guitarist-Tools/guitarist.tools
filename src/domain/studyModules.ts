import { newStudy, type Material, type Study, type View } from './studies';

type ModuleKind = Material['kind'];
export type ViewChoices = Partial<Record<View, boolean>>;
export const moduleLabels = {
  rhythm: 'tabs.rhythm', harmony: 'exercises.library.progression', melody: 'study.melody',
  scale: 'tools.scaleExplorer', tab: 'tabs.title', metronome: 'tools.metronome',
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

/** An explicit choice applies to every module sharing the view. Only new modules supply defaults. */
export function attachModuleViews(
  study: Pick<Study, ModuleKind | 'views'>, kind: ModuleKind, choices: ViewChoices, restoring = false,
): View[] {
  const views = [...study.views];
  for (const view of Object.keys(viewModules) as View[]) {
    if (!viewModules[view].includes(kind) || views.includes(view)) continue;
    const useDefault = !restoring && moduleViews[kind] === view &&
      !moduleKinds.some(k => study[k] && moduleViews[k] === view);
    if (choices[view] ?? useDefault) views.push(view);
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

/** Keep shared views and unrelated manual selections when a module is removed. */
export function detachModuleViews(study: Pick<Study, ModuleKind | 'views'>, kind: ModuleKind): View[] {
  return study.views.filter(view => !viewModules[view].includes(kind)
    || viewModules[view].some(k => k !== kind && study[k]));
}
