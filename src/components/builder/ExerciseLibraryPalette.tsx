import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  getVisibleExercisePresets,
  type ExerciseWidgetConfig,
  type HighLevelExercisePreset,
} from '../../domain/routineWidgets';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { useIsPhone } from '../../hooks/useIsPhone';
import type { BuilderDragPayload } from './useBuilderPointerDrag';
import { useI18n } from '../../i18n/useI18n';
import styles from '../../pages/WorkoutsPage.module.css';

interface ExerciseLibraryPaletteProps {
  readonly extractedSongs: readonly TrackJobRecord[];
  readonly isLoadingSongs: boolean;
  readonly embedded?: boolean;
  readonly onAddPreset: (preset: HighLevelExercisePreset) => void;
  readonly onAddSongWidget: (widget: ExerciseWidgetConfig, title: string, durationMin: number) => void;
  readonly onStartDrag: (payload: BuilderDragPayload, e: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * Right-hand Exercise Library for the Routine Builder:
 * - Exercises: 7 high-level reusable widgets (CAGED, CAGED Shapes, CAGED Heatmap, Galloping, Legato, Bending, Song).
 * - Songs: real extracted songs currently available in Songs.
 */
export function ExerciseLibraryPalette({
  extractedSongs,
  isLoadingSongs,
  embedded = false,
  onAddPreset,
  onAddSongWidget,
  onStartDrag,
}: ExerciseLibraryPaletteProps) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const [paletteTab, setPaletteTab] = useState<'exercises' | 'songs'>('exercises');
  const mode = useWorkspaceMode();
  const visiblePresets = useMemo(() => getVisibleExercisePresets(mode), [mode]);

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

      <div className={styles.paletteList}>
        {paletteTab === 'exercises' ? (
          visiblePresets.map((preset) => (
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
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon="add"
                aria-label={`${t('ui.add')} ${preset.label}`}
                onClick={() => onAddPreset(preset)}
              >
                {t('ui.add')}
              </Button>
            </div>
          ))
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
                  aria-label={`${t('ui.add')} ${meta.title}`}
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
