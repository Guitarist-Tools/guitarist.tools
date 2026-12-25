import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { BuilderPreset } from '../../domain/linkedWorkouts';
import { studyIcon } from '../../domain/studyIcons';
import { moduleKinds, moduleLabels } from '../../domain/studyModules';
import {
  getFolderBreadcrumbs,
  isFolderDescendant,
  type CustomTabDocument,
  type TabFolder,
} from '../../domain/tabBuilder';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import { useExerciseFilter } from '../exercises/useExerciseFilter';
import { ModuleBadges } from '../studies/ModuleBadges';
import { Badge, Button, ModalDialog, SegmentedControl } from '../ui/Primitives';
import styles from './ExerciseLibraryPickerModal.module.css';

interface ExerciseLibraryPickerModalProps {
  readonly open: boolean;
  readonly presets: readonly BuilderPreset[];
  readonly libraryTabs: readonly CustomTabDocument[];
  readonly tabFolders: readonly TabFolder[];
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly isLoadingSongs: boolean;
  readonly existingCounts: ReadonlyMap<string, number>;
  readonly advanced: boolean;
  readonly onClose: () => void;
  readonly onAddSelection: (selection: {
    presets: BuilderPreset[];
    tabs: CustomTabDocument[];
    songs: TrackJobRecord[];
  }) => void;
  readonly onCreateNew: () => void;
}

export function ExerciseLibraryPickerModal({
  open,
  presets,
  libraryTabs,
  tabFolders,
  extractedSongs,
  isLoadingSongs,
  existingCounts,
  advanced,
  onClose,
  onAddSelection,
  onCreateNew,
}: ExerciseLibraryPickerModalProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const presetIds = useMemo(() => presets.map((p) => p.id), [presets]);
  const filter = useExerciseFilter(presetIds);
  const [tab, setTab] = useState<'exercises' | 'tabs' | 'songs'>('exercises');
  const [tabFolder, setTabFolder] = useState('');
  const [query, setQuery] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<string[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(true);

  const selectedSet = useMemo(() => new Set(selectedOrder), [selectedOrder]);

  const toggleKey = (key: string) => {
    setSelectedOrder((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const resetAndClose = () => {
    setSelectedOrder([]);
    setQuery('');
    setTabFolder('');
    onClose();
  };

  const handleConfirm = () => {
    const presetMap = new Map(presets.map((p) => [`preset:${p.id}`, p]));
    const tabMap = new Map(libraryTabs.map((doc) => [`tab:${doc.id}`, doc]));
    const songMap = new Map(extractedSongs.map((s) => [`song:${s.id}`, s]));
    const chosenPresets: BuilderPreset[] = [];
    const chosenTabs: CustomTabDocument[] = [];
    const chosenSongs: TrackJobRecord[] = [];
    for (const key of selectedOrder) {
      const p = presetMap.get(key);
      if (p) chosenPresets.push(p);
      const doc = tabMap.get(key);
      if (doc) chosenTabs.push(doc);
      const s = songMap.get(key);
      if (s) chosenSongs.push(s);
    }
    if (chosenPresets.length === 0 && chosenTabs.length === 0 && chosenSongs.length === 0) return;
    onAddSelection({ presets: chosenPresets, tabs: chosenTabs, songs: chosenSongs });
    resetAndClose();
  };

  const search = query.trim().toLocaleLowerCase();
  const filteredPresets = useMemo(() => presets.filter((preset) => {
    if (search && ![preset.label, preset.subtitle, filter.index.keywords(preset.id)]
      .some((text) => text.toLocaleLowerCase().includes(search))) {
      return false;
    }
    return filter.matches(preset.id, preset.study);
  }), [filter, presets, search]);

  const personal = filteredPresets.filter((p) => p.id.startsWith('custom-'));
  const templates = filteredPresets.filter((p) => !p.id.startsWith('custom-'));

  const filteredTabs = useMemo(() => libraryTabs.filter((doc) => {
    if (tabFolder === 'unfiled' && doc.folderId) return false;
    if (tabFolder && tabFolder !== 'unfiled' && (!doc.folderId || !isFolderDescendant(tabFolders, doc.folderId, tabFolder))) return false;
    if (!search) return true;
    const folderPath = getFolderBreadcrumbs(tabFolders, doc.folderId).map((f) => f.name).join(' / ');
    return [doc.title, doc.artist ?? '', folderPath].some((s) => s.toLocaleLowerCase().includes(search));
  }), [libraryTabs, search, tabFolder, tabFolders]);

  const filteredSongs = useMemo(() => extractedSongs.filter((job) => {
    if (!search) return true;
    const meta = getTrackDisplayMetadata(job);
    return [meta.title, meta.artist ?? ''].some((s) => s.toLocaleLowerCase().includes(search));
  }), [extractedSongs, search]);

  const hasStudies = presets.some((p) => Boolean(p.study));
  const availableModules = moduleKinds.filter((kind) =>
    presets.some((p) => Boolean(p.study?.[kind])),
  );

  const renderPresetRow = (preset: BuilderPreset) => {
    const key = `preset:${preset.id}`;
    const checked = selectedSet.has(key);
    const folder = filter.index.locations.get(preset.id);
    const tags = filter.index.tagsOf(preset.id);
    const count = existingCounts.get(preset.id) ?? 0;
    return (
      <li
        key={preset.id}
        className={`${styles.item} ${checked ? styles.itemSelected : ''}`}
        onClick={() => toggleKey(key)}
      >
        <input
          type="checkbox"
          checked={checked}
          aria-label={preset.label}
          onChange={() => toggleKey(key)}
          onClick={(e) => e.stopPropagation()}
        />
        <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">
          {preset.study ? studyIcon(preset.study) : 'graphic_eq'}
        </span>
        <div className={styles.info}>
          <div className={styles.nameRow}>
            <span>{preset.label}</span>
            {preset.study && <ModuleBadges study={preset.study} />}
            {count > 0 && (
              <Badge tone="neutral">
                {count === 1 ? t('builder.inRoutine') : t('builder.inRoutineCount', { count })}
              </Badge>
            )}
          </div>
          <div className={styles.meta}>
            <span className="mono-tabular">{preset.defaultDurationMin}m</span> · {preset.subtitle}
            {folder ? ` · ${folder.name}` : ''}
            {tags.map((tag) => ` #${tag.name}`).join('')}
          </div>
        </div>
      </li>
    );
  };

  const templateTitle = t(advanced ? 'exercises.library.templates' : 'exercises.library.builtIn');
  const showGrouped = filter.scope === 'all' && personal.length > 0 && templates.length > 0;
  const templatesVisible = showGrouped ? (Boolean(search) || filter.active || templatesOpen) : true;

  return (
    <ModalDialog
      open={open}
      size="xl"
      scrollMode="inner"
      title={t('builder.addItems')}
      onClose={resetAndClose}
      footer={
        <div className={styles.footer}>
          <Button
            variant="secondary"
            icon="add"
            onClick={() => {
              resetAndClose();
              onCreateNew();
            }}
          >
            {t('study.new')}
          </Button>
          <div className={styles.footerRight}>
            <Button variant="ghost" onClick={resetAndClose}>{t('common.cancel')}</Button>
            <Button
              variant="primary"
              icon="add"
              disabled={selectedOrder.length === 0}
              onClick={handleConfirm}
            >
              {t('builder.addSelected', { count: selectedOrder.length })}
            </Button>
          </div>
        </div>
      }
    >
      <div className={styles.body}>
        <div className={styles.topRow}>
          <SegmentedControl
            ariaLabel={t('ui.libraryCategory')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'exercises', label: `${t('nav.exercises')} (${presets.length})` },
              { value: 'tabs', label: `${t('nav.tabs')} (${libraryTabs.length})` },
              { value: 'songs', label: `${t('nav.songs')} (${extractedSongs.length})` },
            ]}
          />
          <input
            type="search"
            className={styles.search}
            value={query}
            aria-label={tab === 'exercises' ? t('exercises.library.search') : t('common.search')}
            placeholder={tab === 'exercises' ? t('exercises.library.search') : t('common.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {tab === 'exercises' ? (
          <>
            <div className={styles.filterRow}>
              <div className={styles.chipGroup} role="group" aria-label={t('exercises.library.filters')}>
                {(['all', 'custom', 'templates'] as const).map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    aria-pressed={filter.scope === scope}
                    className={`${styles.chip} ${filter.scope === scope ? styles.chipActive : ''}`}
                    onClick={() => filter.setScope(scope)}
                  >
                    {scope === 'all'
                      ? t('organize.all')
                      : scope === 'custom'
                        ? t('exercises.library.mine')
                        : templateTitle}
                  </button>
                ))}
              </div>

              {filter.index.folders.length > 0 && (
                <select
                  aria-label={t('ui.folderPath')}
                  value={filter.folder}
                  onChange={(e) => filter.setFolder(e.target.value)}
                >
                  <option value="">{t('organize.all')}</option>
                  <option value="unfiled">{t('organize.unfiled')}</option>
                  {filter.index.folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>{folder.name}</option>
                  ))}
                </select>
              )}

              {filter.active && (
                <Button size="sm" variant="ghost" icon="close" onClick={filter.clearAll}>
                  {t('common.clear')}
                </Button>
              )}
            </div>

            {hasStudies && availableModules.length > 0 && (
              <div className={styles.chipGroup} role="group" aria-label={t('exercises.library.modules')}>
                {availableModules.map((kind) => {
                  const pressed = filter.modules.includes(kind);
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={pressed}
                      className={`${styles.chip} ${pressed ? styles.chipActive : ''}`}
                      onClick={() => filter.toggleModule(kind)}
                    >
                      {t(moduleLabels[kind])}
                    </button>
                  );
                })}
              </div>
            )}

            {filter.index.tags.length > 0 && (
              <div className={styles.chipGroup} role="group" aria-label={t('organize.tags')}>
                {filter.index.tags.map((tag) => {
                  const pressed = filter.tags.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={pressed}
                      className={`${styles.chip} ${pressed ? styles.chipActive : ''}`}
                      onClick={() =>
                        filter.setTags(
                          pressed
                            ? filter.tags.filter((id) => id !== tag.id)
                            : [...filter.tags.filter((id) => id !== 'untagged'), tag.id],
                        )
                      }
                    >
                      #{tag.name}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredPresets.length === 0 ? (
              <div className={styles.empty}>
                <p role="status">{t('exercises.library.none')}</p>
              </div>
            ) : showGrouped ? (
              <>
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>
                    {t('exercises.library.mine')} ({personal.length})
                  </h3>
                  <ul className={styles.list}>{personal.map(renderPresetRow)}</ul>
                </div>
                <div className={styles.section}>
                  <button
                    type="button"
                    className={styles.sectionToggle}
                    aria-expanded={templatesVisible}
                    onClick={() => setTemplatesOpen((prev) => !prev)}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {templatesVisible ? 'expand_more' : 'chevron_right'}
                    </span>
                    <span>{templateTitle} ({templates.length})</span>
                  </button>
                  {templatesVisible && (
                    <ul className={styles.list}>{templates.map(renderPresetRow)}</ul>
                  )}
                </div>
              </>
            ) : (
              <ul className={styles.list}>{filteredPresets.map(renderPresetRow)}</ul>
            )}
          </>
        ) : tab === 'tabs' ? (
          <>
            {tabFolders.length > 0 && (
              <div className={styles.chipGroup} role="group" aria-label={t('ui.folderPath')}>
                <button
                  type="button"
                  aria-pressed={tabFolder === ''}
                  className={`${styles.chip} ${tabFolder === '' ? styles.chipActive : ''}`}
                  onClick={() => setTabFolder('')}
                >
                  {t('common.all')}
                </button>
                <button
                  type="button"
                  aria-pressed={tabFolder === 'unfiled'}
                  className={`${styles.chip} ${tabFolder === 'unfiled' ? styles.chipActive : ''}`}
                  onClick={() => setTabFolder('unfiled')}
                >
                  {t('organize.unfiled')}
                </button>
                {tabFolders.map((folder) => {
                  const pressed = tabFolder === folder.id;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      aria-pressed={pressed}
                      className={`${styles.chip} ${pressed ? styles.chipActive : ''}`}
                      onClick={() => setTabFolder(pressed ? '' : folder.id)}
                    >
                      {folder.name}
                    </button>
                  );
                })}
              </div>
            )}

            {libraryTabs.length === 0 ? (
              <div className={styles.empty}>
                <p>{t('builder.noTabs')}</p>
                <Link to="/tabs" onClick={resetAndClose} style={{ color: 'var(--accent-primary)' }}>
                  {t('builder.openTabs')}
                </Link>
              </div>
            ) : filteredTabs.length === 0 ? (
              <div className={styles.empty}>
                <p role="status">{t('exercises.library.none')}</p>
              </div>
            ) : (
              <ul className={styles.list}>
                {filteredTabs.map((doc) => {
                  const key = `tab:${doc.id}`;
                  const checked = selectedSet.has(key);
                  const folderPath = getFolderBreadcrumbs(tabFolders, doc.folderId).map((f) => f.name).join(' / ');
                  const barLabel = t(doc.bars.length === 1 ? 'ramp.bar' : 'ramp.bars');
                  const count = existingCounts.get(key) ?? 0;
                  return (
                    <li
                      key={doc.id}
                      className={`${styles.item} ${checked ? styles.itemSelected : ''}`}
                      onClick={() => toggleKey(key)}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={doc.title}
                        onChange={() => toggleKey(key)}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">queue_music</span>
                      <div className={styles.info}>
                        <div className={styles.nameRow}>
                          <span>{doc.title}</span>
                          {count > 0 && (
                            <Badge tone="neutral">
                              {count === 1 ? t('builder.inRoutine') : t('builder.inRoutineCount', { count })}
                            </Badge>
                          )}
                        </div>
                        <div className={styles.meta}>
                          {[doc.artist, folderPath, `${doc.bars.length} ${barLabel}`, `${doc.bpm} BPM`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : isLoadingSongs ? (
          <div className={styles.empty}>
            <p>{t('common.loading')}</p>
          </div>
        ) : filteredSongs.length === 0 ? (
          <div className={styles.empty}>
            <p>{t('ui.noStems')}</p>
            <Link to="/track-extraction" onClick={resetAndClose} style={{ color: 'var(--accent-primary)' }}>
              {t('palette.goSongs')}
            </Link>
          </div>
        ) : (
          <ul className={styles.list}>
            {filteredSongs.map((job) => {
              const key = `song:${job.id}`;
              const checked = selectedSet.has(key);
              const meta = getTrackDisplayMetadata(job);
              const sectionCount = data.trackStudio.songPracticeByJobId[job.id]?.sections.length ?? 0;
              const count = existingCounts.get(key) ?? 0;
              return (
                <li
                  key={job.id}
                  className={`${styles.item} ${checked ? styles.itemSelected : ''}`}
                  onClick={() => toggleKey(key)}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={meta.title}
                    onChange={() => toggleKey(key)}
                    onClick={(e) => e.stopPropagation()}
                  />
                  <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">album</span>
                  <div className={styles.info}>
                    <div className={styles.nameRow}>
                      <span>{meta.title}</span>
                      {count > 0 && (
                        <Badge tone="neutral">
                          {count === 1 ? t('builder.inRoutine') : t('builder.inRoutineCount', { count })}
                        </Badge>
                      )}
                    </div>
                    <div className={styles.meta}>
                      {meta.artist ?? t('nav.songs')}
                      {job.median_bpm ? ` · ${Math.round(job.median_bpm)} BPM` : ''}
                      {sectionCount > 0 ? ` · ${sectionCount} ${t('markers.section')}` : ''}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ModalDialog>
  );
}
