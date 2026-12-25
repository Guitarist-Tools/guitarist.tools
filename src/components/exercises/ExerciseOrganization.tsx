import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  indexOrganization,
  isValidOrganizationName,
  MAX_ORGANIZATION_NAME_LENGTH,
  nameKey,
  tagChanges,
  type NamedItem,
} from '../../domain/exerciseOrganization';
import { newId } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import type { ExerciseFilter } from './useExerciseFilter';
import styles from './ExerciseOrganization.module.css';

type Kind = 'folder' | 'tag';
type Edit = { kind: Kind; item?: NamedItem };

export function EditName({ kind, item, close, created }: Edit & { close: () => void; created?: (id: string) => void }) {
  const { t } = useI18n();
  const { data, organize } = usePractice();
  const [name, setName] = useState(item?.name ?? '');
  const [target, setTarget] = useState('');
  const [action, setAction] = useState<'name' | 'delete' | 'merge'>('name');
  const form = useId();
  const errorId = useId();
  const missingId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const mergeSelectRef = useRef<HTMLSelectElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const tag = kind === 'tag';
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const choices = index[tag ? 'tags' : 'folders'];
  const currentItem = item ? index.canonical.get(item.id) : undefined;
  const currentId = currentItem?.id;
  const missing = Boolean(item && !currentItem);
  const duplicate = choices.some(other => other.id !== currentId && nameKey(other.name) === nameKey(name));
  const mergeChoices = choices.filter(other => other.id !== currentId);
  const resolvedTarget = index.canonical.get(target)?.id ?? '';
  const valid = !missing && (action === 'name' ? isValidOrganizationName(name) && !duplicate
    : action === 'delete' || mergeChoices.some(entry => entry.id === resolvedTarget));
  const displayName = currentItem?.name ?? item?.name ?? '';
  const title = action === 'delete' ? t('ui.deleteItem', { name: displayName })
    : action === 'merge' ? t('organize.mergeTag', { name: displayName })
    : item ? t(tag ? 'organize.renameTag' : 'ui.renameFolder') : t(tag ? 'organize.createTag' : 'ui.createFolder');

  useEffect(() => {
    if (missing) cancelButtonRef.current?.focus();
    else if (action === 'name') nameInputRef.current?.focus();
    else if (action === 'merge') mergeSelectRef.current?.focus();
    else cancelButtonRef.current?.focus();
  }, [action, missing]);

  const nameDescribedBy = [missing ? missingId : '', duplicate ? errorId : ''].filter(Boolean).join(' ') || undefined;

  return <ModalDialog open title={title} onClose={close} footer={<>
    {action !== 'name' && (
      <Button variant="ghost" icon="arrow_back" onClick={() => setAction('name')}>
        {t('common.back')}
      </Button>
    )}
    <Button ref={cancelButtonRef} onClick={close}>{t('common.cancel')}</Button>
    <Button type="submit" form={form} disabled={!valid} variant={action === 'delete' ? 'danger' : 'primary'}>
      {action === 'delete' ? t('common.delete') : action === 'merge' ? t('organize.merge') : t('common.save')}
    </Button>
  </>}>
    <form id={form} className={styles.stack} onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      if (action === 'name') {
        const id = currentId ?? newId(kind);
        organize({ action, id, name });
        if (!item) created?.(id);
      } else if (currentId) {
        organize({ action: 'delete', id: currentId, mergeInto: action === 'merge' ? resolvedTarget : undefined });
      }
      close();
    }}>
      {missing && <p id={missingId} role="alert">{t('organize.itemRemoved')}</p>}
      {action === 'name' && <>
        <label className={styles.field}>{t(tag ? 'organize.tagName' : 'ui.folderName')}
          <input
            ref={nameInputRef}
            value={name}
            required
            disabled={missing}
            autoFocus={!missing}
            maxLength={MAX_ORGANIZATION_NAME_LENGTH}
            aria-invalid={duplicate}
            aria-describedby={nameDescribedBy}
            onChange={event => setName(event.target.value)}
          />
        </label>
        {duplicate && <p id={errorId} role="alert">{t('organize.duplicate')}</p>}
        {item && !missing && <div className={styles.row}>
          {tag && mergeChoices.length > 0 && (
            <Button icon="sync_alt" onClick={() => setAction('merge')}>{t('organize.merge')}</Button>
          )}
          <Button variant="ghost" icon="delete" onClick={() => setAction('delete')}>{t('common.delete')}</Button>
        </div>}
      </>}
      {action === 'delete' && <p>{t(tag ? 'organize.keepExercises' : 'organize.returnUnfiled')}</p>}
      {action === 'merge' && <label className={styles.field}>{t('organize.mergeInto')}
        <select
          ref={mergeSelectRef}
          value={resolvedTarget}
          disabled={missing}
          aria-describedby={missing ? missingId : undefined}
          onChange={event => setTarget(event.target.value)}
        >
          <option value="" disabled>—</option>
          {mergeChoices.map(other => <option key={other.id} value={other.id}>{other.name}</option>)}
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
  const visibleOptions = options.filter(item => nameKey(item.name).includes(nameKey(query)));
  return <div className={styles.stack}>
    <div className={styles.row}>
      {tags.length > 0 && <input className={styles.search} type="search" value={query}
        placeholder={t('organize.searchTags')} aria-label={t('organize.searchTags')}
        onChange={event => setQuery(event.target.value)} />}
      {create && <Button icon="add" size="sm" onClick={() => { setQuery(''); create(); }}>{t('organize.createTag')}</Button>}
    </div>
    {visibleOptions.length > 0 ? (
      <div className={styles.choices} role="group" aria-label={t('organize.tags')}>
        {visibleOptions.map(item => {
          const { id, name } = item;
          const checked = selected.includes(id);
          return <div className={styles.choice} key={id}>
            <label>
              <input type="checkbox" checked={checked} onChange={() => {
                if (checked) change(selected.filter(other => other !== id));
                else change(id === 'untagged' ? [id] : [...selected.filter(other => other !== 'untagged'), id]);
              }} />
              {name}
              {counts && <span className={styles.count}>{counts.get(id) ?? 0}</span>}
            </label>
            {edit && id !== 'untagged' && <Button size="sm" variant="ghost" icon="edit"
              aria-label={t('markers.edit', { name })} onClick={() => edit(item)} />}
          </div>;
        })}
      </div>
    ) : (
      tags.length > 0 && <p className={styles.hint} role="status">{t('organize.noMatchingTags')}</p>
    )}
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

export function ExerciseFolderPicker({ folders, value, onChange, autoFocus, disabled, selectId, compact = false }: {
  folders: NamedItem[]; value: string; onChange: (id: string) => void;
  autoFocus?: boolean; disabled?: boolean; selectId?: string; compact?: boolean;
}) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  return <div className={compact ? styles.compactRow : styles.row}>
    <select id={selectId} disabled={disabled} autoFocus={autoFocus} aria-label={selectId ? undefined : t('ui.folderPath')} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{t('organize.unfiled')}</option>
      {folders.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {compact ? (
      <Button
        disabled={disabled}
        size="sm"
        icon="create_new_folder"
        aria-label={t('ui.createFolder')}
        title={t('ui.createFolder')}
        onClick={() => setCreating(true)}
      />
    ) : (
      <Button disabled={disabled} size="sm" icon="create_new_folder" onClick={() => setCreating(true)}>{t('ui.createFolder')}</Button>
    )}
    {creating && <EditName kind="folder" close={() => setCreating(false)} created={onChange} />}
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
  const targetFolder = index.canonical.get(folder)?.id ?? null;
  const move = kind === 'folder';
  return <ModalDialog open title={move ? t('ui.moveItem', { name: title }) : t('organize.tags') + ' · ' + title}
    onClose={close} footer={<>
      <Button onClick={close}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => {
        organize(move ? { action: 'assign', id, folderId: targetFolder } : tagChanges(id, previous, selected));
        close();
      }}>{t(move ? 'ui.move' : 'common.save')}</Button>
    </>}>
    {move ? <ExerciseFolderPicker folders={index.folders} value={targetFolder ?? ''} onChange={setFolder} autoFocus />
      : <TagPicker selected={selected} change={setSelected} />}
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
