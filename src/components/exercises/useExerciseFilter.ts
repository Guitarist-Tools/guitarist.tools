import { useCallback, useMemo, useState } from 'react';
import { indexOrganization, type OrganizationIndex } from '../../domain/exerciseOrganization';
import type { Material, Study } from '../../domain/studyTypes';
import { usePractice } from '../../state/store';

export type ExerciseScope = 'all' | 'custom' | 'templates';
export type StudyModuleKind = Material['kind'];

function reconcileFilterForMode(
  index: OrganizationIndex,
  folder: string,
  tags: readonly string[],
  scope: ExerciseScope,
  modules: readonly StudyModuleKind[],
  availableIds?: readonly string[],
): { folder: string; tags: string[]; scope: ExerciseScope; modules: StudyModuleKind[] } {
  if (!availableIds) return { folder: '', tags: [], scope: 'all', modules: [] };
  const matchesFolder = (id: string, candidateFolder: string) =>
    !candidateFolder || (index.locations.get(id)?.id ?? 'unfiled') === candidateFolder;
  const matchesTag = (id: string, key: string) => key === 'untagged'
    ? !index.members.has(id)
    : Boolean(index.members.get(id)?.has(index.canonical.get(key)!));
  const matchesScope = (id: string, candidateScope: ExerciseScope) =>
    candidateScope === 'all' || (candidateScope === 'custom' ? id.startsWith('custom-') : !id.startsWith('custom-'));
  const nextScope: ExerciseScope = scope !== 'all' && availableIds.some(id => matchesScope(id, scope)) ? scope : 'all';
  const nextFolder = folder && availableIds.some(id => matchesFolder(id, folder)) ? folder : '';
  const nextTags = tags.filter(key => availableIds.some(id => matchesTag(id, key)));
  const hasMatch = availableIds.some(id =>
    matchesScope(id, nextScope) && matchesFolder(id, nextFolder) && nextTags.every(key => matchesTag(id, key)));
  return hasMatch
    ? { folder: nextFolder, tags: nextTags, scope: nextScope, modules: [...modules] }
    : { folder: '', tags: [], scope: 'all', modules: [] };
}

export function useExerciseFilter(availableIds?: readonly string[]) {
  const { data } = usePractice();
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [location, setFolder] = useState('');
  const [selection, setTags] = useState<string[]>([]);
  const [scope, setScope] = useState<ExerciseScope>('all');
  const [modules, setModules] = useState<StudyModuleKind[]>([]);
  const [view, setView] = useState<'folders' | 'tags'>('folders');
  const folder = location === 'unfiled' ? location : index.canonical.get(location)?.id ?? '';
  const tags = selection.includes('untagged') ? ['untagged'] : index.canonicalTags(selection);
  const modeKey = `${data.workspaceMode?.instrument ?? 'guitar'}:${data.workspaceMode?.profile ?? 'classic'}`;
  const [prevModeKey, setPrevModeKey] = useState(modeKey);

  if (prevModeKey !== modeKey) {
    setPrevModeKey(modeKey);
    const next = reconcileFilterForMode(index, folder, tags, scope, modules, availableIds);
    if (next.folder !== location) setFolder(next.folder);
    if (next.scope !== scope) setScope(next.scope);
    if (next.tags.length !== selection.length || next.tags.some((id, i) => selection[i] !== id)) {
      setTags(next.tags);
    }
    if (next.modules.length !== modules.length) setModules(next.modules);
  }

  const toggleModule = useCallback((kind: StudyModuleKind) => {
    setModules(prev => prev.includes(kind) ? prev.filter(k => k !== kind) : [...prev, kind]);
  }, []);

  const clearAll = useCallback(() => {
    setFolder('');
    setTags([]);
    setScope('all');
    setModules([]);
  }, []);

  const inFolder = (id: string) => !folder || (index.locations.get(id)?.id ?? 'unfiled') === folder;
  const tagged = (id: string) => tags.every(key => key === 'untagged'
    ? !index.members.has(id)
    : index.members.get(id)?.has(index.canonical.get(key)!));
  const matchesScope = (id: string) =>
    scope === 'all' || (scope === 'custom' ? id.startsWith('custom-') : !id.startsWith('custom-'));
  const matchesStudyModules = (study?: Study) =>
    modules.length === 0 || Boolean(study && modules.every(kind => Boolean(study[kind])));

  return {
    index,
    folder,
    tags,
    scope,
    modules,
    view,
    setFolder,
    setTags,
    setScope,
    setModules,
    toggleModule,
    setView,
    clearAll,
    inFolder,
    tagged,
    matchesScope,
    matchesStudyModules,
    active: Boolean(folder) || tags.length > 0 || scope !== 'all' || modules.length > 0,
    matches: (id: string, study?: Study) =>
      matchesScope(id) && inFolder(id) && tagged(id) && matchesStudyModules(study),
  };
}
export type ExerciseFilter = ReturnType<typeof useExerciseFilter>;
