import { newStudy, type Material, type Study, type View } from './studies';

type ModuleKind = Material['kind'];
export const moduleLabels = {
  rhythm: 'tabs.rhythm', harmony: 'exercises.library.progression', melody: 'study.melody',
  scale: 'tools.scaleExplorer', tab: 'tabs.title', metronome: 'tools.metronome',
} as const satisfies Record<ModuleKind, string>;
export const moduleKinds = Object.keys(moduleLabels) as ModuleKind[];
export const moduleViews: Partial<Record<ModuleKind, View>> = {
  rhythm: 'grid', harmony: 'chart', tab: 'tab', melody: 'fretboard', scale: 'fretboard',
};

// Preserve historical defaults for imported scores, built-ins and migrations.
export function newBlankStudy(...args: Parameters<typeof newStudy>): Study {
  return { ...newStudy(...args), views: [], click: false, countIn: 0 };
}

export function isBlankStudy(study: Study) {
  return !study.views.length && !study.click && !study.countIn && !moduleKinds.some(kind => study[kind]);
}

/** Remove only the detached module's default view if no remaining attached module uses it. */
export function detachModuleViews(study: Pick<Study, ModuleKind | 'views'>, kind: ModuleKind): View[] {
  const defaultView = moduleViews[kind];
  if (!defaultView) return study.views;
  const sharedByOther = moduleKinds.some(k => k !== kind && study[k] && moduleViews[k] === defaultView);
  return sharedByOther ? study.views : study.views.filter(view => view !== defaultView);
}
