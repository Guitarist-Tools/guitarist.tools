import { useMemo, useState } from 'react';
import { indexOrganization, type OrganizationIndex } from '../../domain/exerciseOrganization';
import { usePractice } from '../../state/store';

function reconcileFilterForMode(
  index: OrganizationIndex,
  folder: string,
  tags: readonly string[],
  availableIds?: readonly string[],
): { folder: string; tags: string[] } {
  if (!availableIds) return { folder: '', tags: [] };
  const matchesFolder = (id: string, candidateFolder: string) =>
    !candidateFolder || (index.locations.get(id)?.id ?? 'unfiled') === candidateFolder;
  const matchesTag = (id: string, key: string) => key === 'untagged'
    ? !index.members.has(id)
    : Boolean(index.members.get(id)?.has(index.canonical.get(key)!));
  const nextFolder = folder && availableIds.some(id => matchesFolder(id, folder)) ? folder : '';
  const nextTags = tags.filter(key => availableIds.some(id => matchesTag(id, key)));
  const hasMatch = availableIds.some(id =>
    matchesFolder(id, nextFolder) && nextTags.every(key => matchesTag(id, key)));
  return hasMatch ? { folder: nextFolder, tags: nextTags } : { folder: '', tags: [] };
}

export function useExerciseFilter(availableIds?: readonly string[]) {
  const { data } = usePractice();
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [location, setFolder] = useState('');
  const [selection, setTags] = useState<string[]>([]);
  const [view, setView] = useState<'folders' | 'tags'>('folders');
  const folder = location === 'unfiled' ? location : index.canonical.get(location)?.id ?? '';
  const tags = selection.includes('untagged') ? ['untagged'] : index.canonicalTags(selection);
  const modeKey = `${data.workspaceMode?.instrument ?? 'guitar'}:${data.workspaceMode?.profile ?? 'classic'}`;
  const [prevModeKey, setPrevModeKey] = useState(modeKey);

  if (prevModeKey !== modeKey) {
    setPrevModeKey(modeKey);
    const next = reconcileFilterForMode(index, folder, tags, availableIds);
    if (next.folder !== location) setFolder(next.folder);
    if (next.tags.length !== selection.length || next.tags.some((id, i) => selection[i] !== id)) {
      setTags(next.tags);
    }
  }

  const inFolder = (id: string) => !folder || (index.locations.get(id)?.id ?? 'unfiled') === folder;
  const tagged = (id: string) => tags.every(key => key === 'untagged'
    ? !index.members.has(id)
    : index.members.get(id)?.has(index.canonical.get(key)!));
  return {
    index, folder, tags, view, setFolder, setTags, setView, inFolder, tagged,
    active: !!folder || tags.length > 0,
    matches: (id: string) => inFolder(id) && tagged(id),
  };
}
export type ExerciseFilter = ReturnType<typeof useExerciseFilter>;
