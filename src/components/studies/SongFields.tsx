import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { SongMaterial } from '../../domain/studyTypes';
import { clampSongPlaybackRate, MAX_SONG_PLAYBACK_RATE, MIN_SONG_PLAYBACK_RATE } from '../../domain/trackStudioPrefs';
import { songSectionLabel } from '../../i18n/songSectionLabels';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { resolveSavedSectionRange } from '../../tracks/songMarkersMath';
import { STANDARD_SONG_SECTION_OPTIONS } from '../../tracks/songSectionMath';
import { collectAvailableTabCandidates, collectSongSectionOptions } from '../../tracks/tabSyncMath';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import styles from './Study.module.css';

interface SongFieldsProps {
  value: SongMaterial;
  onChange: (next: SongMaterial) => void;
}

export function SongFields({ value, onChange }: SongFieldsProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { library: allTabs } = useTabLibrary();
  const { extractedJobs, isLoading } = useAvailableSongs(true);

  const tabCandidates = useMemo(
    () => collectAvailableTabCandidates(data.tabSongs, allTabs.tabs),
    [data.tabSongs, allTabs.tabs],
  );

  const selectedJob = value.trackJobId
    ? extractedJobs.find((job) => job.id === value.trackJobId)
    : undefined;

  const savedStudioSections = useMemo(() => {
    if (!selectedJob || !selectedJob.duration_seconds) return [];
    const map = data.trackStudio.songPracticeByJobId[selectedJob.id];
    if (!map) return [];
    return map.sections
      .map((sec) => {
        const range = resolveSavedSectionRange(map.markers, sec, selectedJob.duration_seconds!);
        return range ? { value: sec.name, label: sec.name, range } : null;
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [data.trackStudio.songPracticeByJobId, selectedJob]);

  const tabSections = useMemo(() => {
    if (!selectedJob) {
      return value.songTitle
        ? collectSongSectionOptions(value.songTitle, value.artist ?? '', tabCandidates)
        : [];
    }
    const meta = getTrackDisplayMetadata(selectedJob);
    return collectSongSectionOptions(
      `${meta.title} ${selectedJob.original_filename}`,
      meta.artist ?? value.artist ?? '',
      tabCandidates,
    );
  }, [selectedJob, tabCandidates, value.artist, value.songTitle]);

  const hasSong = Boolean(value.trackJobId || value.songTitle?.trim());
  const speedPct = Math.round(clampSongPlaybackRate(value.playbackRate) * 100);
  const effectiveBpm = value.sourceBpm
    ? Math.round(value.sourceBpm * clampSongPlaybackRate(value.playbackRate))
    : undefined;

  const handleSelectSong = (raw: string) => {
    if (!raw) {
      const next: SongMaterial = {
        ...value,
        title: t('stats.source.song'),
        trackJobId: undefined,
        strictTrackJobId: undefined,
        songTitle: undefined,
        artist: undefined,
        sourceBpm: undefined,
        sectionQuery: undefined,
        sectionRange: undefined,
        autoLoop: false,
      };
      onChange(next);
      return;
    }
    const job = extractedJobs.find((item) => item.id === raw);
    if (!job) return;
    const meta = getTrackDisplayMetadata(job);
    onChange({
      ...value,
      title: meta.title,
      trackJobId: job.id,
      strictTrackJobId: true,
      songTitle: meta.title,
      artist: meta.artist ?? undefined,
      sourceBpm: job.median_bpm && job.median_bpm > 0 ? job.median_bpm : undefined,
      sectionQuery: undefined,
      sectionRange: undefined,
      autoLoop: false,
    });
  };

  const handleSelectSection = (nextSection: string) => {
    if (!nextSection) {
      onChange({
        ...value,
        sectionQuery: undefined,
        sectionRange: undefined,
        autoLoop: false,
      });
      return;
    }
    const saved = savedStudioSections.find((sec) => sec.value === nextSection);
    onChange({
      ...value,
      sectionQuery: nextSection,
      sectionRange: saved?.range,
      autoLoop: true,
    });
  };

  const activeSection = value.sectionQuery ?? '';
  const sectionInPool =
    !activeSection ||
    savedStudioSections.some((sec) => sec.value === activeSection) ||
    tabSections.some((sec) => sec.value === activeSection) ||
    STANDARD_SONG_SECTION_OPTIONS.some((sec) => sec.value === activeSection);

  return (
    <div className={styles.stack}>
      {isLoading ? (
        <p className={styles.note}>{t('common.loading')}</p>
      ) : extractedJobs.length === 0 ? (
        <p className={styles.note}>
          {t('study.songNoStems')}{' '}
          <Link to="/track-extraction" style={{ color: 'var(--accent-primary)' }}>
            {t('palette.goSongs')}
          </Link>
        </p>
      ) : null}

      <div className={styles.fieldGrid}>
        <label className={styles.field}>
          <span>{t('stats.source.song')}</span>
          <select
            value={value.trackJobId ?? ''}
            onChange={(e) => handleSelectSong(e.target.value)}
          >
            <option value="">{t('builder.chooseSong')}</option>
            {value.trackJobId && !selectedJob && value.songTitle && (
              <option value={value.trackJobId}>
                {value.songTitle}{value.artist ? ` — ${value.artist}` : ''}
              </option>
            )}
            {extractedJobs.map((job) => {
              const meta = getTrackDisplayMetadata(job);
              return (
                <option key={job.id} value={job.id}>
                  {meta.title}{meta.artist ? ` — ${meta.artist}` : ''}
                </option>
              );
            })}
          </select>
        </label>

        <label className={styles.field}>
          <span>{t('study.songSection')}</span>
          <select
            value={activeSection}
            disabled={!hasSong}
            onChange={(e) => handleSelectSection(e.target.value)}
          >
            <option value="">{t(hasSong ? 'builder.fullSong' : 'builder.chooseSong')}</option>
            {savedStudioSections.length > 0 && (
              <optgroup label={t('nav.songs')}>
                {savedStudioSections.map((sec) => (
                  <option key={sec.value} value={sec.value}>
                    {sec.label}
                  </option>
                ))}
              </optgroup>
            )}
            {tabSections.length > 0 ? (
              <optgroup label={t('builder.tabSections')}>
                {tabSections.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {songSectionLabel(t, opt)}
                  </option>
                ))}
              </optgroup>
            ) : hasSong && savedStudioSections.length === 0 ? (
              <optgroup label={t('builder.estimatedSections')}>
                {STANDARD_SONG_SECTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {songSectionLabel(t, opt)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {!sectionInPool && activeSection && (
              <option value={activeSection}>{activeSection}</option>
            )}
          </select>
        </label>
      </div>

      <label className={styles.field}>
        <span>
          {t('study.songSpeed')} · <span className="mono-tabular">{speedPct}%</span>
          {effectiveBpm ? <span className="mono-tabular"> (~{effectiveBpm} BPM)</span> : null}
        </span>
        <input
          type="range"
          min={Math.round(MIN_SONG_PLAYBACK_RATE * 100)}
          max={Math.round(MAX_SONG_PLAYBACK_RATE * 100)}
          step={1}
          value={speedPct}
          onChange={(e) =>
            onChange({
              ...value,
              playbackRate: clampSongPlaybackRate(Number(e.target.value) / 100),
            })
          }
        />
      </label>

      <div className={styles.row}>
        <label>
          <input
            type="checkbox"
            checked={value.autoLoop}
            onChange={(e) => onChange({ ...value, autoLoop: e.target.checked })}
          />
          {t('builder.loopSection')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={value.autoCountIn}
            onChange={(e) => onChange({ ...value, autoCountIn: e.target.checked })}
          />
          {t('songs.countIn')}
        </label>
      </div>
    </div>
  );
}
