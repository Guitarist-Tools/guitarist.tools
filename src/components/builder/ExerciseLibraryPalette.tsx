import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router-dom';
import type { BuilderPreset } from '../../domain/linkedWorkouts';
import type { ExerciseWidgetConfig } from '../../domain/routineWidgets';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import { ExerciseFilters } from '../exercises/ExerciseOrganization';
import { useExerciseFilter } from '../exercises/useExerciseFilter';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { useIsPhone } from '../../hooks/useIsPhone';
import type { BuilderDragPayload } from './useBuilderPointerDrag';
import { useI18n } from '../../i18n/useI18n';
import styles from '../../pages/WorkoutsPage.module.css';

interface ExerciseLibraryPaletteProps {
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly isLoadingSongs: boolean;
  readonly embedded?: boolean;
  readonly presets: readonly BuilderPreset[];
  readonly onAddPreset: (preset: BuilderPreset) => void;
  readonly onAddSongWidget: (widget: ExerciseWidgetConfig, title: string, durationMin: number) => void;
  readonly onStartDrag: (payload: BuilderDragPayload, e: ReactPointerEvent<HTMLElement>) => void;
}

export function ExerciseLibraryPalette({
  presets,
  extractedSongs,
  isLoadingSongs,
  embedded = false,
  onAddPreset,
  onAddSongWidget,
  onStartDrag,
}: ExerciseLibraryPaletteProps) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const presetIds = useMemo(
    () => presets.filter(preset => preset.study || preset.definition).map(preset => preset.id),
    [presets],
  );
  const filter = useExerciseFilter(presetIds);
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase();
  const candidates = presets.filter(preset => [preset.label, preset.subtitle, filter.index.keywords(preset.id)]
    .some(text => text.toLocaleLowerCase().includes(search)));
  const visible = candidates.filter(preset => !filter.active ||
    ((preset.study || preset.definition) && filter.matches(preset.id)));
  const [paletteTab, setPaletteTab] = useState<'exercises' | 'songs'>('exercises');

  const content = (
    <>
      <div className={styles.paletteHeader}>
        {!embedded && <h2 className={styles.paletteTitle}>{t('ui.exerciseLibrary')}</h2>}
        <SegmentedControl
          ariaLabel={t('ui.libraryCategory')}
          value={paletteTab}
          onChange={setPaletteTab}
          options={[
            { value: 'exercises', label: t('nav.exercises') },
            { value: 'songs', label: `${t('nav.songs')} (${extractedSongs.length})` },
          ]}
        />
      </div>
      <p className={styles.paletteHint}>
        {t(isPhone ? 'ui.addToRoutineTouch' : 'ui.addToRoutine')}
      </p>

      {paletteTab === 'exercises' && <>
        <input className={styles.paletteSearch} type="search" value={query} aria-label={t('exercises.library.search')}
          placeholder={t('exercises.library.search')} onChange={event => setQuery(event.target.value)} />
        <ExerciseFilters filter={filter} ids={candidates.filter(preset => preset.study || preset.definition).map(preset => preset.id)} />
      </>}
      <div className={styles.paletteList}>
        {paletteTab === 'exercises' ? (
          visible.length === 0 ? (
            <div className={styles.emptyDrop}>
              <p role="status">{t('exercises.library.none')}</p>
            </div>
          ) : (
            visible.map((preset) => (
              <div
                key={preset.id}
                className={styles.paletteItem}
                onPointerDown={(e) =>
                  onStartDrag({ kind: 'preset', presetId: preset.id, label: preset.label }, e)
                }
              >
                <span className={styles.dragHandle} aria-hidden="true">
                  <span className="material-symbols-outlined">drag_indicator</span>
                </span>
                <div className={styles.paletteInfo}>
                  <div className={styles.paletteName}>{preset.label}</div>
                  <div className={styles.paletteMeta}>
                    <span className="mono-tabular">{preset.defaultDurationMin}m</span> · {preset.subtitle}
                    {filter.index.tagsOf(preset.id).map(tag => <span key={tag.id}> #{tag.name}</span>)}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="add"
                  onClick={() => onAddPreset(preset)}
                >
                  {t('ui.add')}
                  <span className="sr-only"> · {preset.label}</span>
                </Button>
              </div>
            ))
          )
        ) : isLoadingSongs ? (
          <div className={styles.emptyDrop}>
            <p>{t('common.loading')}</p>
          </div>
        ) : extractedSongs.length === 0 ? (
          <div className={styles.emptyDrop}>
            <p>{t('ui.noStems')}</p>
            <Link
              to="/track-extraction"
              style={{ color: 'var(--accent-primary)', fontSize: 'var(--text-xs)' }}
            >
              {t('palette.goSongs')}
            </Link>
          </div>
        ) : (
          extractedSongs.map((job) => {
            const meta = getTrackDisplayMetadata(job);
            return (
              <div
                key={job.id}
                className={styles.paletteItem}
                onPointerDown={(e) =>
                  onStartDrag({ kind: 'extracted-song', jobId: job.id, label: meta.title }, e)
                }
              >
                <span className={styles.dragHandle} aria-hidden="true">
                  <span className="material-symbols-outlined">drag_indicator</span>
                </span>
                <div className={styles.paletteInfo}>
                  <div className={styles.paletteName}>{meta.title}</div>
                  <div className={styles.paletteMeta}>
                    {meta.artist ?? t('nav.songs')}
                    {job.median_bpm ? ` · ${Math.round(job.median_bpm)} BPM` : ''}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="add"
                  onClick={() =>
                    onAddSongWidget(
                      {
                        type: 'song',
                        trackJobId: job.id,
                        songTitle: meta.title,
                        artist: meta.artist ?? undefined,
                        playbackRate: 1.0,
                      },
                      meta.title,
                      15,
                    )
                  }
                >
                  {t('ui.add')}
                  <span className="sr-only"> {meta.title}</span>
                </Button>
              </div>
            );
          })
        )}
      </div>
    </>
  );

  if (embedded) {
    return <div className={styles.paletteCard}>{content}</div>;
  }

  return <Card className={styles.paletteCard}>{content}</Card>;
}
