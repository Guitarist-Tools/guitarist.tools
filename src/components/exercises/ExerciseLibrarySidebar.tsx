import { useState } from 'react';
import { nameKey, type NamedItem } from '../../domain/exerciseOrganization';
import { moduleKinds, moduleLabels } from '../../domain/studyModules';
import type { Study } from '../../domain/studyTypes';
import { useI18n } from '../../i18n/useI18n';
import { EditName } from './ExerciseOrganization';
import type { ActiveExerciseDrag } from './useExerciseFolderDrag';
import type { ExerciseFilter, StudyModuleKind } from './useExerciseFilter';
import styles from './ExerciseLibrarySidebar.module.css';

export interface SidebarExerciseItem {
  readonly id: string;
  readonly key: string;
  readonly study?: Study;
}

interface ExerciseLibrarySidebarProps {
  readonly filter: ExerciseFilter;
  readonly items: readonly SidebarExerciseItem[];
  readonly hasStudies: boolean;
  readonly advanced: boolean;
  readonly activeDrag?: ActiveExerciseDrag | null;
}

type EditState = { kind: 'folder' | 'tag'; item?: NamedItem };

export function ExerciseLibrarySidebar({
  filter,
  items,
  hasStudies,
  advanced,
  activeDrag = null,
}: ExerciseLibrarySidebarProps) {
  const { t } = useI18n();
  const [edit, setEdit] = useState<EditState>();
  const [tagQuery, setTagQuery] = useState('');

  const { index, scope, folder, tags, modules, setScope, setFolder, setTags, toggleModule } = filter;

  const customCount = items.filter((it) => it.id.startsWith('custom-')).length;
  const templateCount = items.length - customCount;
  const unfiledCount = items.filter((it) => !index.locations.has(it.key)).length;

  const folderCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const moduleCounts = new Map<StudyModuleKind, number>();
  let untaggedCount = 0;

  for (const it of items) {
    const loc = index.locations.get(it.key);
    if (loc) folderCounts.set(loc.id, (folderCounts.get(loc.id) ?? 0) + 1);
    const attached = index.members.get(it.key);
    if (!attached || attached.size === 0) {
      untaggedCount += 1;
    } else {
      for (const tag of attached) tagCounts.set(tag.id, (tagCounts.get(tag.id) ?? 0) + 1);
    }
    if (it.study) {
      for (const kind of moduleKinds) {
        if (it.study[kind]) moduleCounts.set(kind, (moduleCounts.get(kind) ?? 0) + 1);
      }
    }
  }

  const visibleTags = index.tags.filter((tag) =>
    !tagQuery.trim() || nameKey(tag.name).includes(nameKey(tagQuery)),
  );
  const activeModules = moduleKinds.filter((kind) => (moduleCounts.get(kind) ?? 0) > 0 || modules.includes(kind));

  const isAllActive = scope === 'all' && !folder;
  const isCustomActive = scope === 'custom' && !folder;
  const isTemplatesActive = scope === 'templates' && !folder;
  const isUnfiledActive = folder === 'unfiled';
  const isDragging = Boolean(activeDrag);

  const toggleTag = (tagId: string) => {
    if (tags.includes(tagId)) {
      setTags(tags.filter((id) => id !== tagId));
    } else if (tagId === 'untagged') {
      setTags(['untagged']);
    } else {
      setTags([...tags.filter((id) => id !== 'untagged'), tagId]);
    }
  };

  return (
    <aside className={styles.sidebar} aria-label={t('exercises.library.filters')}>
      <div className={styles.section}>
        <button
          type="button"
          className={`${styles.navBtn} ${isAllActive ? styles.active : ''}`}
          aria-pressed={isAllActive}
          onClick={() => {
            setScope('all');
            setFolder('');
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">library_music</span>
          <span className={styles.label}>{t('organize.all')}</span>
          <span className={styles.count}>{items.length}</span>
        </button>

        <button
          type="button"
          className={`${styles.navBtn} ${isCustomActive ? styles.active : ''}`}
          aria-pressed={isCustomActive}
          onClick={() => {
            setScope('custom');
            setFolder('');
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">tune</span>
          <span className={styles.label}>{t('exercises.library.mine')}</span>
          <span className={styles.count}>{customCount}</span>
        </button>

        <button
          type="button"
          className={`${styles.navBtn} ${isTemplatesActive ? styles.active : ''}`}
          aria-pressed={isTemplatesActive}
          onClick={() => {
            setScope('templates');
            setFolder('');
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">auto_awesome</span>
          <span className={styles.label}>
            {t(advanced ? 'exercises.library.templates' : 'exercises.library.builtIn')}
          </span>
          <span className={styles.count}>{templateCount}</span>
        </button>

        <button
          type="button"
          data-exercise-drop-target="unfiled"
          className={[
            styles.navBtn,
            isUnfiledActive ? styles.active : '',
            isDragging ? styles.dropReady : '',
            activeDrag?.hoveredTarget === 'unfiled' ? styles.dropActive : '',
          ].filter(Boolean).join(' ')}
          aria-pressed={isUnfiledActive}
          onClick={() => {
            setScope('all');
            setFolder(isUnfiledActive ? '' : 'unfiled');
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">folder_open</span>
          <span className={styles.label}>{t('organize.unfiled')}</span>
          <span className={styles.count}>{unfiledCount}</span>
        </button>
      </div>

      <div className={styles.divider} />

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <span className={styles.sectionTitle}>{t('tabs.folders')}</span>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t('ui.createFolder')}
            title={t('ui.createFolder')}
            onClick={() => setEdit({ kind: 'folder' })}
          >
            <span className="material-symbols-outlined" aria-hidden="true">create_new_folder</span>
          </button>
        </div>

        {index.folders.length > 0 && (
          <>
            <ul className={styles.navList}>
              {index.folders.map((entry) => {
                const isActive = folder === entry.id;
                return (
                  <li
                    key={entry.id}
                    data-exercise-drop-target={entry.id}
                    className={[
                      styles.navRow,
                      isActive ? styles.active : '',
                      isDragging ? styles.dropReady : '',
                      activeDrag?.hoveredTarget === entry.id ? styles.dropActive : '',
                    ].filter(Boolean).join(' ')}
                  >
                    <button
                      type="button"
                      className={styles.navBtn}
                      aria-pressed={isActive}
                      onClick={() => {
                        setScope('all');
                        setFolder(isActive ? '' : entry.id);
                      }}
                    >
                      <span className="material-symbols-outlined" aria-hidden="true">
                        {isActive ? 'folder_open' : 'folder'}
                      </span>
                      <span className={styles.label}>{entry.name}</span>
                      <span className={styles.count}>{folderCounts.get(entry.id) ?? 0}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={t('markers.edit', { name: entry.name })}
                      title={t('ui.renameFolder')}
                      onClick={() => setEdit({ kind: 'folder', item: entry })}
                    >
                      <span className="material-symbols-outlined" aria-hidden="true">edit</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className={`${styles.hint} ${styles.dragHint}`}>{t('exercises.library.dropToMove')}</p>
          </>
        )}
      </div>

      {hasStudies && activeModules.length > 0 && (
        <>
          <div className={styles.divider} />
          <div className={styles.section}>
            <div className={styles.sectionHead}>
              <span className={styles.sectionTitle}>{t('exercises.library.modules')}</span>
            </div>
            <div className={styles.chipGrid} role="group" aria-label={t('exercises.library.modules')}>
              {activeModules.map((kind) => {
                const pressed = modules.includes(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={pressed}
                    className={`${styles.chip} ${pressed ? styles.chipActive : ''}`}
                    onClick={() => toggleModule(kind)}
                  >
                    <span>{t(moduleLabels[kind])}</span>
                    <span className={styles.count}>{moduleCounts.get(kind) ?? 0}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      <div className={styles.divider} />

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          <span className={styles.sectionTitle}>{t('organize.tags')}</span>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t('organize.createTag')}
            title={t('organize.createTag')}
            onClick={() => setEdit({ kind: 'tag' })}
          >
            <span className="material-symbols-outlined" aria-hidden="true">add</span>
          </button>
        </div>

        {index.tags.length > 0 && (
          <input
            type="search"
            className={styles.tagSearch}
            value={tagQuery}
            placeholder={t('organize.searchTags')}
            aria-label={t('organize.searchTags')}
            onChange={(e) => setTagQuery(e.target.value)}
          />
        )}

        <div className={styles.tagList} role="group" aria-label={t('organize.tags')}>
          <div className={`${styles.tagRow} ${tags.includes('untagged') ? styles.tagRowActive : ''}`}>
            <label className={styles.tagLabel}>
              <input
                type="checkbox"
                checked={tags.includes('untagged')}
                onChange={() => toggleTag('untagged')}
              />
              <span className={styles.label}>{t('organize.untagged')}</span>
              <span className={styles.count}>{untaggedCount}</span>
            </label>
          </div>
          {visibleTags.length === 0 && tagQuery.trim() && (
            <p className={styles.hint} role="status">{t('organize.noMatchingTags')}</p>
          )}
          {visibleTags.map((tag) => {
            const checked = tags.includes(tag.id);
            return (
              <div key={tag.id} className={`${styles.tagRow} ${checked ? styles.tagRowActive : ''}`}>
                <label className={styles.tagLabel}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTag(tag.id)}
                  />
                  <span className={styles.label}>#{tag.name}</span>
                  <span className={styles.count}>{tagCounts.get(tag.id) ?? 0}</span>
                </label>
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={t('markers.edit', { name: tag.name })}
                  onClick={() => setEdit({ kind: 'tag', item: tag })}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">edit</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {edit && <EditName {...edit} close={() => setEdit(undefined)} />}
    </aside>
  );
}
