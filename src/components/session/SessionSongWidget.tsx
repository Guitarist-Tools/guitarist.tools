import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useNavigationGuard } from '../../state/navigationGuard';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { DEFAULT_SONG_PLAYBACK_RATE } from '../../domain/trackStudioPrefs';
import type { SongWidgetConfig } from '../../domain/routineWidgets';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { usePractice } from '../../state/store';
import { matchSongWidgetJob } from '../../tracks/songWidgetMatch';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { ExerciseNotes } from '../exercises/ExerciseNotes';
import { StemMixer } from '../tracks/StemMixer';
import type { RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { useI18n } from '../../i18n/useI18n';
import { Button, Card } from '../ui/Primitives';

interface SessionSongWidgetProps {
  readonly widget: SongWidgetConfig;
  readonly useBlockTempo?: boolean;
  readonly workoutContext?: WorkoutContext;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}

/**
 * Reusable Song Player widget embedded directly inside a practice session.
 * Mounts the exact same `StemMixer` used by the Songs studio (no duplication).
 */
export function SessionSongWidget({
  widget,
  useBlockTempo = false,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: SessionSongWidgetProps) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const { data: practiceData, saveTrackMixPreset } = usePractice();
  const { guardAction } = useNavigationGuard();
  const { isMobileNativeApp } = getRuntimeCapabilities();
  const { apiBaseUrl, extractedJobs, isLoading, engineError, refresh } = useAvailableSongs(
    true,
    widget.trackJobId,
  );
  const [overrideJobId, setOverrideJobId] = useState<string>('');

  const matchedJob = useMemo(
    () => matchSongWidgetJob(extractedJobs, widget, overrideJobId),
    [extractedJobs, overrideJobId, widget],
  );

  if (
    isLoading &&
    (!apiBaseUrl ||
      !matchedJob ||
      (widget.trackJobId && matchedJob.id !== widget.trackJobId && !overrideJobId))
  ) {
    return (
      <Card>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          {t(isMobileNativeApp ? 'session.loadingSyncedStems' : 'session.startingEngineStems')}
        </p>
      </Card>
    );
  }

  if (!apiBaseUrl || extractedJobs.length === 0 || !matchedJob) {
    return (
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <h2 style={{ fontSize: 'var(--text-md)' }}>
            {widget.songTitle
              ? t('session.songTitleHeader', { title: widget.songTitle })
              : t('session.songWidgetFallback')}
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
            {engineError
              ? t('session.localEngineError', { error: engineError })
              : widget.strictTrackJobId
                ? t('session.arrangementUnavailable')
                : t(isMobileNativeApp ? 'session.syncSongFirst' : 'session.extractSongFirst')}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <Button variant="secondary" size="sm" icon="refresh" onClick={() => void refresh(true)}>
              {t('session.retryConnection')}
            </Button>
            <Link
              to="/track-extraction"
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                event.preventDefault();
                guardAction(() => navigate('/track-extraction'));
              }}
              style={{ color: 'var(--accent-primary)', fontSize: 'var(--text-sm)', alignSelf: 'center' }}
            >
              {t('session.openSongsStudio')}
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  const useSavedSection = !widget.strictTrackJobId || matchedJob.id === widget.trackJobId;
  const savedMix = practiceData.trackStudio.trackMixByJobId[matchedJob.id];
  const initialPlaybackRate =
    useBlockTempo ||
    (savedMix?.playbackRate === undefined &&
      widget.playbackRate !== undefined &&
      Math.abs(widget.playbackRate - DEFAULT_SONG_PLAYBACK_RATE) > 0.001)
      ? widget.playbackRate
      : undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      {extractedJobs.length > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            inlineSize: '100%',
            minInlineSize: 0,
          }}
        >
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              inlineSize: '100%',
              minInlineSize: 0,
              fontSize: 'var(--text-xs)',
              color: 'var(--text-secondary)',
            }}
          >
            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{t('session.activeSong')}</span>
            <select
              value={matchedJob.id}
              style={{
                flex: 1,
                minInlineSize: 0,
                maxInlineSize: isPhone ? '100%' : '24rem',
                fontSize: isPhone ? '1rem' : 'var(--text-xs)',
              }}
              onChange={(e) => setOverrideJobId(e.target.value)}
            >
              {extractedJobs.map((job) => {
                const meta = getTrackDisplayMetadata(job);
                return (
                  <option key={job.id} value={job.id}>
                    {meta.title}
                    {meta.artist ? ` — ${meta.artist}` : ''}
                  </option>
                );
              })}
            </select>
          </label>
        </div>
      )}

      <ExerciseNotes
        key={`song:${matchedJob.id}`}
        exerciseId={`song:${matchedJob.id}`}
        description=""
        value={savedMix?.notes ?? ''}
        onChange={(next) => saveTrackMixPreset(matchedJob.id, { notes: next })}
      />

      <StemMixer
        key={`${matchedJob.id}:${widget.sectionQuery ?? ''}:${widget.sectionRange ? `${widget.sectionRange.startTime}-${widget.sectionRange.endTime}` : ''}`}
        apiBaseUrl={apiBaseUrl}
        job={matchedJob}
        headingLevel="h2"
        initialPlaybackRate={initialPlaybackRate}
        initialSectionQuery={useSavedSection ? widget.sectionQuery : undefined}
        initialSectionRange={useSavedSection ? widget.sectionRange : undefined}
        initialAutoLoop={useSavedSection ? widget.autoLoop : undefined}
        initialAutoCountIn={useSavedSection && widget.autoCountIn === true ? true : undefined}
        workoutContext={workoutContext}
        onPlayingChange={onPlayingChange}
        onRegisterTransport={onRegisterTransport}
      />
    </div>
  );
}
