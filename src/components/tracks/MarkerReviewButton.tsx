import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { buildMarkerReview, previewMarkerReview } from '../../tracks/markerReview';
import { numberSongMarkers, type SongPracticeMap } from '../../tracks/songMarkersMath';
import type { TrackLoopRange } from '../../tracks/trackLoopMath';
import { Button, ModalDialog } from '../ui/Primitives';
import type { SongMarkersPanelProps } from './SongMarkersPanel';
import styles from './SongMarkersPanel.module.css';

type Props = Pick<SongMarkersPanelProps, 'chapters' | 'tabSource' | 'tabSourceKey' |
  'syncPending' | 'markers' | 'sections' | 'markersLocked' | 'duration' | 'disabled' | 'onImportFromTab'>;

function time(sec: number) {
  return formatTrackTime(sec, { showMilliseconds: true });
}

function span({ startTime, endTime }: TrackLoopRange) {
  return `${time(startTime)}–${time(endTime)}`;
}

function practiceVersion({ markers, sections, markersLocked }: SongPracticeMap) {
  return JSON.stringify([numberSongMarkers(markers), sections, markersLocked]);
}

export function MarkerReviewButton({
  chapters, tabSource, tabSourceKey, syncPending, markers, sections,
  markersLocked, duration, disabled, onImportFromTab,
}: Props) {
  const { t } = useI18n();
  const [session, setSession] = useState<{
    source: string;
    practice: string;
    review: ReturnType<typeof buildMarkerReview>;
    selected: ReadonlySet<string>;
  } | null>(null);
  const map = { markers, sections, markersLocked };
  const sourceVersion = () => JSON.stringify([tabSourceKey, tabSource, duration, chapters]);
  const title = t(markers.length ? 'markers.redetect' : 'markers.import');
  const open = () => {
    const review = buildMarkerReview(map, chapters, duration);
    setSession({
      source: sourceVersion(), practice: practiceVersion(map),
      review, selected: review.initialSelection,
    });
  };
  const close = () => setSession(null);
  const toggle = (id: string) => {
    if (!session) return;
    const selected = new Set(session.selected);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    setSession({ ...session, selected });
  };

  const stale = session && (sourceVersion() !== session.source || practiceVersion(map) !== session.practice);
  const changes = session?.review.boundaries.filter(b => b.saved?.time !== b.proposed.time) ?? [];
  const preview = session && previewMarkerReview(session.review, session.selected);
  const hasChanges = changes.length > 0 || !!preview?.additions.length;
  const busy = disabled || syncPending || duration <= 0;
  const apply = () => {
    const next = preview?.next;
    if (!session || busy || stale || !next) return;
    onImportFromTab(prev => practiceVersion(prev) === session.practice ? next : prev);
    close();
  };
  const warning = stale ? t('markers.reviewStale')
    : syncPending ? t('syncedTab.syncingShort')
      : preview?.issue === 'locked' ? t('markers.reviewLocked')
        : preview?.issue === 'limit' ? t('markers.reviewLimit')
          : preview?.issue === 'boundary' ? t('markers.reviewBoundary') : '';

  return (
    <>
      {chapters.length > 0 && (
        <Button
          variant="secondary"
          size="sm"
          icon={markers.length ? 'refresh' : 'auto_awesome'}
          disabled={busy}
          aria-haspopup="dialog"
          title={markers.length ? title : t('markers.importHint')}
          onClick={open}
        >
          {title}
        </Button>
      )}
      {session && preview && (
        <ModalDialog
          open
          title={title}
          onClose={close}
          dialogClassName={styles.reviewDialog}
          footer={<>
            <Button variant="secondary" onClick={close}>
              {t(hasChanges && !stale ? 'common.cancel' : 'common.close')}
            </Button>
            {hasChanges && !stale && (
              <Button variant="primary" disabled={busy || !preview.next} onClick={apply}>
                {t('markers.reviewApply')}
              </Button>
            )}
          </>}
        >
          <div className={styles.review}>
            <div>
              <strong>{t('ui.tabSource')}</strong> · {tabSource}
              {chapters.some(ch => ch.source === 'beat-map-estimate') && (
                <span> · {t('markers.reviewEstimated')}</span>
              )}
            </div>
            {!stale && !hasChanges && <p>{t('markers.reviewSame')}</p>}
            {!stale && changes.length > 0 && (
              <section>
                <div className={styles.reviewRow}>
                  <strong>{t('markers.marker')}</strong>
                  <strong>{t('common.saved')}</strong>
                  <strong>{t('songs.gridProposed')}</strong>
                </div>
                {changes.map(({ saved, proposed, uncertain }) => (
                  <label key={proposed.id} className={styles.reviewRow}>
                    <span className={styles.reviewName}>
                      <input
                        type="checkbox"
                        checked={session.selected.has(proposed.id)}
                        disabled={busy || markersLocked}
                        onChange={() => toggle(proposed.id)}
                      />
                      <span>
                        {saved ? saved.label || t('markers.marker') : proposed.label}
                        {saved && saved.label !== proposed.label && <> · TAB {proposed.label}</>}
                        {uncertain && <small>{t('markers.reviewMatch')}</small>}
                      </span>
                    </span>
                    <span className="mono-tabular">{saved ? time(saved.time) : t('markers.reviewNew')}</span>
                    <span className="mono-tabular">{time(proposed.time)}</span>
                  </label>
                ))}
              </section>
            )}
            {!stale && preview.additions.length > 0 && (
              <section>
                <strong>{t('markers.reviewLoops')}</strong>
                {preview.additions.map(({ section, range }) => (
                  <label key={section.id} className={styles.reviewLoop}>
                    <span className={styles.reviewName}>
                      <input
                        type="checkbox"
                        checked={!!range && session.selected.has(section.id)}
                        disabled={busy || markersLocked || !range}
                        onChange={() => toggle(section.id)}
                      />
                      {section.name}
                    </span>
                    <span className="mono-tabular">{range ? span(range) : t('markers.reviewEndpoints')}</span>
                  </label>
                ))}
              </section>
            )}
            {!stale && preview.affected.length > 0 && (
              <section>
                <strong>{t('markers.reviewAffected')}</strong>
                {preview.affected.map(({ section, before, after }) => (
                  <div key={section.id} className={styles.reviewLoop}>
                    <span>{section.name}</span>
                    <span className="mono-tabular">{span(before)} → {span(after)}</span>
                  </div>
                ))}
              </section>
            )}
            <div role="status" className={styles.reviewStatus}>{warning}</div>
          </div>
        </ModalDialog>
      )}
    </>
  );
}
