import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { indexOrganization } from '../../domain/exerciseOrganization';
import type { BuilderPreset } from '../../domain/linkedWorkouts';
import { studyIcon } from '../../domain/studyIcons';
import { getFolderBreadcrumbs, type CustomTabDocument, type TabFolder } from '../../domain/tabBuilder';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { ModuleBadges } from '../studies/ModuleBadges';
import { Badge, Button } from '../ui/Primitives';
import styles from './RoutineQuickAdd.module.css';

interface QuickAddItem {
  readonly key: string;
  readonly kind: 'preset' | 'tab' | 'song' | 'create';
  readonly label: string;
  readonly subtitle?: string;
  readonly icon: string;
  readonly preset?: BuilderPreset;
  readonly tabDoc?: CustomTabDocument;
  readonly song?: TrackJobRecord;
  readonly existingCount?: number;
}

interface RoutineQuickAddProps {
  readonly presets: readonly BuilderPreset[];
  readonly libraryTabs: readonly CustomTabDocument[];
  readonly tabFolders: readonly TabFolder[];
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly existingCounts: ReadonlyMap<string, number>;
  readonly onAddPreset: (preset: BuilderPreset) => void;
  readonly onAddTab: (doc: CustomTabDocument) => void;
  readonly onAddSong: (job: TrackJobRecord) => void;
  readonly onOpenLibrary: () => void;
  readonly onCreateNew: (initialTitle?: string) => void;
}

export function RoutineQuickAdd({
  presets,
  libraryTabs,
  tabFolders,
  extractedSongs,
  existingCounts,
  onAddPreset,
  onAddTab,
  onAddSong,
  onOpenLibrary,
  onCreateNew,
}: RoutineQuickAddProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const org = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();

  useViewportClearanceMaxHeight({
    active: open,
    scrollContainerRef: listRef,
    surfaceRef: listRef,
    gapPx: 12,
    dependencyKey: query,
  });

  const items = useMemo<QuickAddItem[]>(() => {
    const q = query.trim().toLocaleLowerCase();
    const userPresets: QuickAddItem[] = [];
    const templatePresets: QuickAddItem[] = [];
    for (const preset of presets) {
      const folder = org.locations.get(preset.id)?.name ?? '';
      const keywords = org.keywords(preset.id);
      if (q && ![preset.label, preset.subtitle, keywords].some((s) => s.toLocaleLowerCase().includes(q))) {
        continue;
      }
      const entry: QuickAddItem = {
        key: `preset:${preset.id}`,
        kind: 'preset',
        label: preset.label,
        subtitle: [
          `${preset.defaultDurationMin}m`,
          preset.subtitle,
          folder,
        ].filter(Boolean).join(' · '),
        icon: preset.study ? studyIcon(preset.study) : 'graphic_eq',
        preset,
        existingCount: existingCounts.get(preset.id) ?? 0,
      };
      if (preset.id.startsWith('custom-')) userPresets.push(entry);
      else templatePresets.push(entry);
    }

    const tabs: QuickAddItem[] = [];
    for (const doc of libraryTabs) {
      const folderPath = getFolderBreadcrumbs(tabFolders, doc.folderId).map((f) => f.name).join(' / ');
      if (q && ![doc.title, doc.artist ?? '', folderPath].some((s) => s.toLocaleLowerCase().includes(q))) {
        continue;
      }
      tabs.push({
        key: `tab:${doc.id}`,
        kind: 'tab',
        label: doc.title,
        subtitle: [
          doc.artist,
          folderPath,
          `${doc.bars.length} ${t(doc.bars.length === 1 ? 'ramp.bar' : 'ramp.bars')}`,
          `${doc.bpm} BPM`,
        ].filter(Boolean).join(' · '),
        icon: 'queue_music',
        tabDoc: doc,
        existingCount: existingCounts.get(`tab:${doc.id}`) ?? 0,
      });
    }

    const songs: QuickAddItem[] = [];
    for (const job of extractedSongs) {
      const meta = getTrackDisplayMetadata(job);
      if (q && ![meta.title, meta.artist ?? ''].some((s) => s.toLocaleLowerCase().includes(q))) {
        continue;
      }
      songs.push({
        key: `song:${job.id}`,
        kind: 'song',
        label: meta.title,
        subtitle: [
          meta.artist ?? t('nav.songs'),
          job.median_bpm ? `${Math.round(job.median_bpm)} BPM` : '',
        ].filter(Boolean).join(' · '),
        icon: 'album',
        song: job,
        existingCount: existingCounts.get(`song:${job.id}`) ?? 0,
      });
    }

    const results = [...userPresets, ...tabs, ...songs, ...templatePresets].slice(0, 12);
    if (query.trim()) {
      results.push({
        key: 'create-new',
        kind: 'create',
        label: t('builder.createAndAdd', { name: query.trim() }),
        icon: 'add',
      });
    }
    return results;
  }, [existingCounts, extractedSongs, libraryTabs, org, presets, query, t, tabFolders]);

  const safeIdx = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;
  const activeItem = items[safeIdx] ?? null;

  const commitItem = (item: QuickAddItem) => {
    if (item.kind === 'preset' && item.preset) {
      onAddPreset(item.preset);
      setQuery('');
      setActiveIndex(0);
    } else if (item.kind === 'tab' && item.tabDoc) {
      onAddTab(item.tabDoc);
      setQuery('');
      setActiveIndex(0);
    } else if (item.kind === 'song' && item.song) {
      onAddSong(item.song);
      setQuery('');
      setActiveIndex(0);
    } else if (item.kind === 'create') {
      const title = query.trim();
      setQuery('');
      setOpen(false);
      onCreateNew(title || undefined);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (items.length > 0) setActiveIndex((i) => (i + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length > 0) setActiveIndex((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === 'Enter' && open && activeItem) {
      e.preventDefault();
      commitItem(activeItem);
      if (activeItem.kind !== 'create') inputRef.current?.focus();
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={barRef} className={styles.bar}>
      <div className={styles.inputWrap}>
        <span className={`material-symbols-outlined ${styles.searchIcon}`} aria-hidden="true">
          add_circle
        </span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={open && activeItem ? `${listboxId}-${activeItem.key}` : undefined}
          aria-label={t('builder.quickAddPlaceholder')}
          placeholder={t('builder.quickAddPlaceholder')}
          className={styles.input}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            // Allow pointer click on listbox option before closing
            window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />

        {open && (
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={t('builder.addItems')}
            className={styles.dropdown}
          >
            {items.length === 0 ? (
              <li className={styles.emptyHint}>{t('exercises.library.none')}</li>
            ) : (
              items.map((item, idx) => (
                <li
                  key={item.key}
                  id={`${listboxId}-${item.key}`}
                  role="option"
                  aria-selected={idx === safeIdx}
                  className={[
                    styles.option,
                    idx === safeIdx ? styles.optionActive : '',
                    item.kind === 'create' ? styles.createOption : '',
                  ].filter(Boolean).join(' ')}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitItem(item);
                  }}
                >
                  <span className={`material-symbols-outlined ${styles.optionIcon}`} aria-hidden="true">
                    {item.icon}
                  </span>
                  <div className={styles.optionCopy}>
                    <div className={styles.optionTitleRow}>
                      <span>{item.label}</span>
                      {item.preset?.study && <ModuleBadges study={item.preset.study} />}
                      {item.existingCount && item.existingCount > 0 ? (
                        <Badge tone="neutral">
                          {item.existingCount === 1
                            ? t('builder.inRoutine')
                            : t('builder.inRoutineCount', { count: item.existingCount })}
                        </Badge>
                      ) : null}
                    </div>
                    {item.subtitle && <div className={styles.optionMeta}>{item.subtitle}</div>}
                  </div>
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      <div className={styles.actions}>
        <Button variant="secondary" size="sm" icon="apps" onClick={onOpenLibrary}>
          {t('builder.browseLibrary')}
        </Button>
        <Button variant="ghost" size="sm" icon="add" onClick={() => onCreateNew()}>
          {t('study.new')}
        </Button>
      </div>
    </div>
  );
}
