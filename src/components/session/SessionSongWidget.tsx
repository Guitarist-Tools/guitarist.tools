import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useNavigationGuard } from '../../state/navigationGuard';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import type { SongWidgetConfig } from '../../domain/routineWidgets';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { matchSongWidgetJob } from '../../tracks/songWidgetMatch';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { StemMixer } from '../tracks/StemMixer';
import { Button, Card } from '../ui/Primitives';

interface SessionSongWidgetProps {
  readonly widget: SongWidgetConfig;
  readonly workoutContext?: WorkoutContext;
}

/**
 * Reusable Song Player widget embedded directly inside a practice session.
 * Mounts the exact same `StemMixer` used by the Songs studio (no duplication).
 */
export function SessionSongWidget({ widget, workoutContext }: SessionSongWidgetProps) {
  const isPhone = useIsPhone();
  const navigate = useNavigate();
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
          {isMobileNativeApp
            ? 'Loading synced multi-track stems…'
            : 'Starting Songs studio engine and loading multi-track stems…'}
        </p>
      </Card>
    );
  }

  if (!apiBaseUrl || extractedJobs.length === 0 || !matchedJob) {
    return (
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <h2 style={{ fontSize: 'var(--text-md)' }}>
            {widget.songTitle ? `Song: ${widget.songTitle}` : 'Song Player Widget'}
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
            {engineError
              ? `Local Songs engine error: ${engineError}`
              : widget.strictTrackJobId
                ? 'The selected arrangement is unavailable in Songs Studio.'
                : isMobileNativeApp
                  ? 'Sync this song from your computer in the Songs studio first so this Song widget can load its multi-track stem mixer.'
                  : 'Extract a track in the Songs studio first so this Song widget can load its multi-track stem mixer.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <Button variant="secondary" size="sm" icon="refresh" onClick={() => void refresh(true)}>
              Retry Connection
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
              Open Songs Studio →
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  const useSavedSection = !widget.strictTrackJobId || matchedJob.id === widget.trackJobId;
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
            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>Active Song</span>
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

      <StemMixer
        key={`${matchedJob.id}:${widget.sectionQuery ?? ''}:${widget.sectionRange ? `${widget.sectionRange.startTime}-${widget.sectionRange.endTime}` : ''}`}
        apiBaseUrl={apiBaseUrl}
        job={matchedJob}
        headingLevel="h2"
        initialPlaybackRate={widget.playbackRate}
        initialSectionQuery={useSavedSection ? widget.sectionQuery : undefined}
        initialSectionRange={useSavedSection ? widget.sectionRange : undefined}
        initialAutoLoop={useSavedSection ? widget.autoLoop : undefined}
        initialAutoCountIn={useSavedSection ? widget.autoCountIn : undefined}
        workoutContext={workoutContext}
      />
    </div>
  );
}
