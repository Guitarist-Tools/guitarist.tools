import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SongWidgetConfig } from '../../domain/routineWidgets';
import type { WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { StemMixer } from '../tracks/StemMixer';
import { Button, Card } from '../ui/Primitives';

interface SessionSongWidgetProps {
  readonly widget: SongWidgetConfig;
  readonly workoutContext?: WorkoutContext;
}

function normalizeTitle(val: string): string {
  return val
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*remaster[^)]*\)/gi, ' ')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const TITLE_STOP_WORDS = new Set(['the', 'and', 'of', 'a', 'an', 'in', 'to', 'on', 'for', 'by']);

function scoreJobTitleMatch(targetNorm: string, jobTitle: string, jobArtist?: string): number {
  const titleNorm = normalizeTitle(jobTitle);
  if (!titleNorm || !targetNorm) return 0;
  if (titleNorm === targetNorm) return 100;
  if (titleNorm.includes(targetNorm) || targetNorm.includes(titleNorm)) return 75;
  const targetTokens = targetNorm.split(' ').filter((w) => w.length >= 2 && !TITLE_STOP_WORDS.has(w));
  if (targetTokens.length === 0) return 0;
  const hayTokens = new Set(
    `${titleNorm} ${normalizeTitle(jobArtist ?? '')}`
      .split(' ')
      .filter((w) => w.length >= 2 && !TITLE_STOP_WORDS.has(w)),
  );
  let hits = 0;
  for (const tok of targetTokens) {
    if (hayTokens.has(tok)) hits += 1;
  }
  return hits > 0 ? Math.round((hits / targetTokens.length) * 65) : 0;
}

/**
 * Reusable Song Player widget embedded directly inside a practice session.
 * Mounts the exact same `StemMixer` used by the Songs studio (no duplication).
 */
export function SessionSongWidget({ widget, workoutContext }: SessionSongWidgetProps) {
  const { apiBaseUrl, extractedJobs, isLoading, engineError, refresh } = useAvailableSongs(
    true,
    widget.trackJobId,
  );
  const [overrideJobId, setOverrideJobId] = useState<string>('');

  const matchedJob = useMemo(() => {
    if (overrideJobId) {
      return extractedJobs.find((j) => j.id === overrideJobId) ?? null;
    }
    if (widget.trackJobId) {
      const byId = extractedJobs.find((j) => j.id === widget.trackJobId);
      if (byId) return byId;
      if (widget.strictTrackJobId) return null;
    }
    if (widget.songTitle) {
      const target = normalizeTitle(widget.songTitle);
      let bestJob: (typeof extractedJobs)[number] | null = null;
      let bestScore = 0;
      for (const j of extractedJobs) {
        const meta = getTrackDisplayMetadata(j);
        const score = scoreJobTitleMatch(target, meta.title, meta.artist ?? undefined);
        if (score > bestScore) {
          bestScore = score;
          bestJob = j;
        }
      }
      if (bestJob && bestScore >= 40) return bestJob;
    }
    return extractedJobs[0] ?? null;
  }, [extractedJobs, overrideJobId, widget.songTitle, widget.strictTrackJobId, widget.trackJobId]);

  if (isLoading && (!matchedJob || (widget.trackJobId && matchedJob.id !== widget.trackJobId && !overrideJobId))) {
    return (
      <Card>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          Starting Songs studio engine and loading multi-track stems…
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
                : 'Extract a track in the Songs studio first so this Song widget can load its multi-track stem mixer.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <Button variant="secondary" size="sm" icon="refresh" onClick={() => void refresh(true)}>
              Retry Connection
            </Button>
            <Link to="/track-extraction" style={{ color: 'var(--accent-primary)', fontSize: 'var(--text-sm)', alignSelf: 'center' }}>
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
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              fontSize: 'var(--text-xs)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Active Song</span>
            <select
              value={matchedJob.id}
              style={{ maxInlineSize: '100%', fontSize: 'var(--text-xs)' }}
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
