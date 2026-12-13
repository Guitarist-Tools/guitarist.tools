import { useId, useMemo, useState } from 'react';
import { cleanName, indexOrganization, nameKey, tagChanges, type NamedItem } from '../../domain/exerciseOrganization';
import { newId } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import type { ExerciseFilter } from './useExerciseFilter';
import styles from './ExerciseOrganization.module.css';

type Kind = 'folder' | 'tag';
type Edit = { kind: Kind; item?: NamedItem };

function EditName({ kind, item, close, created }: Edit & { close: () => void; created?: (id: string) => void }) {
  const { t } = useI18n();
  const { data, organize } = usePractice();
  const [name, setName] = useState(item?.name ?? '');
  const [target, setTarget] = useState('');
  const [action, setAction] = useState<'name' | 'delete' | 'merge'>('name');
  const form = useId();
  const tag = kind === 'tag';
  const choices = indexOrganization(data.exerciseOrganization)[tag ? 'tags' : 'folders'];
  const duplicate = choices.some(other => other.id !== item?.id && nameKey(other.name) === nameKey(name));
  const missing = item && !choices.some(entry => entry.id === item.id);
  const valid = !missing && (action === 'name' ? !!cleanName(name) && !duplicate
    : action === 'delete' || choices.some(entry => entry.id === target));
  const title = action === 'delete' ? t('ui.deleteItem', { name: item!.name })
    : action === 'merge' ? t('organize.mergeTag', { name: item!.name })
    : item ? t(tag ? 'organize.renameTag' : 'ui.renameFolder') : t(tag ? 'organize.createTag' : 'ui.createFolder');
  return <ModalDialog open title={title} onClose={close} footer={<>
    <Button onClick={close}>{t('common.cancel')}</Button>
    <Button type="submit" form={form} disabled={!valid} variant={action === 'delete' ? 'danger' : 'primary'}>
      {action === 'delete' ? t('common.delete') : action === 'merge' ? t('organize.merge') : t('common.save')}
    </Button>
  </>}>
    <form id={form} className={styles.stack} onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      if (action === 'name') {
        const id = item?.id ?? newId(kind);
        organize({ action, id, name });
        if (!item) created?.(id);
      } else if (item) {
        organize({ action: 'delete', id: item.id, mergeInto: action === 'merge' ? target : undefined });
      }
      close();
    }}>
      {action === 'name' && <>
        <label className={styles.stack}>{t(tag ? 'organize.tagName' : 'ui.folderName')}
          <input value={name} required maxLength={64} aria-invalid={duplicate}
            onChange={event => setName(event.target.value)} />
        </label>
        {duplicate && <p role="alert">{t('organize.duplicate')}</p>}
        {item && <div className={styles.row}>
          {tag && choices.length > 1 && <Button icon="layers" onClick={() => setAction('merge')}>{t('organize.merge')}</Button>}
          <Button variant="ghost" icon="delete" onClick={() => setAction('delete')}>{t('common.delete')}</Button>
        </div>}
      </>}
      {action === 'delete' && <p>{t(tag ? 'organize.keepExercises' : 'organize.returnUnfiled')}</p>}
      {action === 'merge' && <label className={styles.stack}>{t('organize.mergeInto')}
        <select value={target} onChange={event => setTarget(event.target.value)}>
          <option value="" disabled>—</option>
          {choices.filter(other => other.id !== item?.id).map(other => <option key={other.id} value={other.id}>{other.name}</option>)}
        </select>
      </label>}
    </form>
  </ModalDialog>;
}

function TagChoices({ tags, selected, change, counts, edit, create }: {
  tags: NamedItem[]; selected: string[]; change: (ids: string[]) => void;
  counts?: Map<string, number>; edit?: (item: NamedItem) => void; create?: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  if (!tags.length && query) setQuery('');
  const options = counts ? [{ id: 'untagged', name: t('organize.untagged') }, ...tags] : tags;
  return <div className={styles.stack}>
    <div className={styles.row}>
      {tags.length > 0 && <input className={styles.search} type="search" value={query}
        placeholder={t('organize.searchTags')} aria-label={t('organize.searchTags')}
        onChange={event => setQuery(event.target.value)} />}
      {create && <Button icon="add" size="sm" onClick={create}>{t('organize.createTag')}</Button>}
    </div>
    <div className={styles.choices} role="group" aria-label={t('organize.tags')}>
      {options.filter(item => nameKey(item.name).includes(nameKey(query))).map(item => {
        const { id, name } = item;
        const checked = selected.includes(id);
        return <div className={styles.choice} key={id}>
          <label>
            <input type="checkbox" checked={checked} aria-label={name} onChange={() => {
              if (checked) change(selected.filter(other => other !== id));
              else change(id === 'untagged' ? [id] : [...selected.filter(other => other !== 'untagged'), id]);
            }} />
            {name}
            {counts && <span>{counts.get(id) ?? 0}</span>}
          </label>
          {edit && id !== 'untagged' && <Button size="sm" variant="ghost" icon="edit"
            aria-label={t('markers.edit', { name })} onClick={() => edit(item)} />}
        </div>;
      })}
    </div>
  </div>;
}

export function TagPicker({ selected, change }: { selected: string[]; change: (ids: string[]) => void }) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { tags } = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [creating, setCreating] = useState(false);
  return <div className={styles.stack}>
    <TagChoices tags={tags} selected={selected} change={change} create={() => setCreating(true)} />
    {creating && <EditName kind="tag" close={() => setCreating(false)} created={id => change([...selected, id])} />}
    {!tags.length && <span className={styles.hint}>{t('organize.untagged')}</span>}
  </div>;
}

export function AssignExercise({ id, title, kind, close }: { id: string; title: string; kind: Kind; close: () => void }) {
  const { t } = useI18n();
  const { data, organize } = usePractice();
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [folder, setFolder] = useState(index.locations.get(id)?.id ?? '');
  const [originalIds] = useState(() => index.tagsOf(id).map(tag => tag.id));
  const [selectedIds, setSelected] = useState(originalIds);
  const previous = index.canonicalTags(originalIds);
  const selected = index.canonicalTags(selectedIds);
  const [creating, setCreating] = useState(false);
  const move = kind === 'folder';
  return <ModalDialog open title={move ? t('ui.moveItem', { name: title }) : t('organize.tags') + ' · ' + title}
    onClose={close} footer={<>
      <Button onClick={close}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => {
        organize(move ? { action: 'assign', id, folderId: folder || null } : tagChanges(id, previous, selected));
        close();
      }}>{t(move ? 'ui.move' : 'common.save')}</Button>
    </>}>
    {move ? <div className={styles.row}>
      <select aria-label={t('ui.folderPath')} value={index.canonical.get(folder)?.id ?? ''} onChange={e => setFolder(e.target.value)}>
        <option value="">{t('organize.unfiled')}</option>
        {index.folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <Button size="sm" icon="create_new_folder" onClick={() => setCreating(true)}>{t('ui.createFolder')}</Button>
      {creating && <EditName kind="folder" close={() => setCreating(false)} created={setFolder} />}
    </div> : <TagPicker selected={selected} change={setSelected} />}
  </ModalDialog>;
}

export function ExerciseFilters({ filter, ids, manage = false }: {
  filter: ExerciseFilter; ids: string[]; manage?: boolean;
}) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<Edit>();
  const { index, view, folder, tags, setFolder, setTags } = filter;
  const folderCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const count = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const id of ids) {
    if (filter.tagged(id)) {
      count(folderCounts, '');
      count(folderCounts, index.locations.get(id)?.id ?? 'unfiled');
    }
    if (filter.inFolder(id)) {
      const attached = index.members.get(id);
      if (!attached) count(tagCounts, 'untagged');
      else for (const tag of attached) count(tagCounts, tag.id);
    }
  }
  const folders = [
    { id: '', name: t('organize.all') }, { id: 'unfiled', name: t('organize.unfiled') }, ...index.folders,
  ];
  const current = index.canonical.get(folder);
  const selected = [
    ...(folder ? [current?.name ?? t('organize.unfiled')] : []),
    ...tags.map(key => index.canonical.get(key)?.name ?? t('organize.untagged')),
  ];
  const controls = <div className={styles.stack}>
    <div className={styles.row}>
      {manage && <SegmentedControl value={view} onChange={filter.setView} ariaLabel={t('ui.exerciseLibrary')}
        options={[{ value: 'folders', label: t('tabs.folders') }, { value: 'tags', label: t('organize.tags') }]} />}
      {(!manage || view === 'folders') && <>
        <select aria-label={t('ui.folderPath')} value={folder} onChange={event => setFolder(event.target.value)}>
          {folders.map(item => <option key={item.id} value={item.id}>{item.name} ({folderCounts.get(item.id) ?? 0})</option>)}
        </select>
        {manage && <>
          {current && <Button size="sm" variant="ghost" icon="edit" onClick={() => setEdit({ kind: 'folder', item: current })}>
            {t('ui.renameFolder')}
          </Button>}
          <Button size="sm" icon="create_new_folder" onClick={() => setEdit({ kind: 'folder' })}>{t('ui.createFolder')}</Button>
        </>}
      </>}
      {filter.active && <Button variant="ghost" size="sm" icon="close" onClick={() => { setFolder(''); setTags([]); }}>
        {t('common.clear')}
      </Button>}
    </div>
    {(!manage || view === 'tags') && <TagChoices tags={index.tags} selected={tags} change={setTags} counts={tagCounts}
      edit={manage ? item => setEdit({ kind: 'tag', item }) : undefined}
      create={manage ? () => setEdit({ kind: 'tag' }) : undefined} />}
    {manage && selected.length > 0 && <span className={styles.hint}>{selected.join(' · ')}</span>}
    {edit && <EditName {...edit} close={() => setEdit(undefined)} />}
  </div>;
  if (manage) return controls;
  if (!index.tags.length && !index.folders.length) return null;
  return <details className={styles.details}>
    <summary>{selected.length ? selected.join(' · ') : t('tabs.folders') + ' · ' + t('organize.tags')}</summary>
    {controls}
  </details>;
}
