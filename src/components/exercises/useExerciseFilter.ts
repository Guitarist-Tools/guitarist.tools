import { useMemo, useState } from 'react';
import { indexOrganization } from '../../domain/exerciseOrganization';
import { usePractice } from '../../state/store';

export function useExerciseFilter() {
  const { data } = usePractice();
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [location, setFolder] = useState('');
  const [selection, setTags] = useState<string[]>([]);
  const [view, setView] = useState<'folders' | 'tags'>('folders');
  const folder = location === 'unfiled' ? location : index.canonical.get(location)?.id ?? '';
  const tags = selection.includes('untagged') ? ['untagged'] : index.canonicalTags(selection);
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
