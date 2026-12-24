import { useCallback, useState } from 'react';
import type { GuitarTuningConfig } from '../../domain/tuning';
import { formatTuningSummary, normalizeGuitarTuning } from '../../domain/tuning';
import type { TabTrack } from '../../domain/tabModel';
import { sanitizeReferenceUrl } from '../../domain/practiceNormalization';
import type { WorkoutBlock } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';
import { ExerciseNotes } from '../exercises/ExerciseNotes';
import { TabPlayer } from '../tabs/TabPlayer';
import { Button, Card } from '../ui/Primitives';
import { sessionBlockText } from './sessionBlockText';
import styles from './SessionReferenceCard.module.css';

interface SessionReferenceCardProps {
  readonly block: WorkoutBlock;
  readonly bpm: number;
  readonly defaultGuitarTuning: GuitarTuningConfig;
  readonly playableBlockTrack: TabTrack | null;
  readonly preferStaticTab?: boolean;
  readonly onBpmChange: (nextBpm: number) => void;
  readonly onSavePersonalTab: (tabDraft: string) => void;
}

function CueList({ cues }: { readonly cues: readonly string[] }) {
  if (cues.length === 0) return null;
  return (
    <ul className={styles.cueList}>
      {cues.map((cue, idx) => (
        <li key={idx} className={styles.cueItem}>
          <span className="material-symbols-outlined" aria-hidden="true">
            check_small
          </span>
          <span>{cue}</span>
        </li>
      ))}
    </ul>
  );
}

function ReferenceLinks({ links }: { readonly links?: WorkoutBlock['links'] }) {
  if (!Array.isArray(links) || links.length === 0) return null;
  const safeLinks = links.flatMap((link) => {
    if (!link || typeof link !== 'object') return [];
    const href = sanitizeReferenceUrl(link.url);
    const label = typeof link.label === 'string' ? link.label.trim() : '';
    return href && label ? [{ href, label }] : [];
  });
  if (safeLinks.length === 0) return null;
  return (
    <div className={styles.linksRow}>
      {safeLinks.map((link, idx) => (
        <a
          key={`${link.href}-${idx}`}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.extLink}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            open_in_new
          </span>
          {link.label}
        </a>
      ))}
    </div>
  );
}

/** Shared Coaching Cues & Reference Tab card for both widget-backed and timer-only session blocks. */
export function SessionReferenceCard({
  block,
  bpm,
  defaultGuitarTuning,
  playableBlockTrack,
  preferStaticTab = false,
  onBpmChange,
  onSavePersonalTab,
}: SessionReferenceCardProps) {
  const { t } = useI18n();
  const savedTunings = useSavedTunings();
  const [isEditingTab, setIsEditingTab] = useState(false);
  const [tabDraft, setTabDraft] = useState(block.tab ?? '');

  const showInteractivePlayer = !preferStaticTab && playableBlockTrack !== null;
  const hasReferenceTab = Boolean(showInteractivePlayer || block.tab || block.songId);
  const { description, subtitle } = sessionBlockText(block);
  // StudySessionWidget owns linked study notes even while the score is loading.
  const linked = block.libraryExerciseId;
  const notes = linked && block.widget?.type !== 'study' && (
    <ExerciseNotes key={linked} exerciseId={linked} description={description} />
  );
  const hasAnyContent = Boolean(
    (!linked && block.cues.length > 0) ||
      subtitle ||
      hasReferenceTab ||
      (block.links && block.links.length > 0),
  );

  const handleExportPdf = useCallback(async () => {
    const { exportTabDocumentToPdf } = await import('../../domain/pdf/exportTabPdf');
    const tuning = normalizeGuitarTuning(block.tabTuning ?? defaultGuitarTuning);
    await exportTabDocumentToPdf({
      title: block.title,
      subtitle,
      tuning: formatTuningSummary(tuning, savedTunings),
      guitarTuning: tuning,
      bpm,
      notes: block.cues,
      tracks: [{ name: block.title, bpm, bars: [], rawAscii: block.tab }],
    });
  }, [block.cues, block.tab, block.tabTuning, block.title, bpm, defaultGuitarTuning, savedTunings, subtitle]);

  if (!hasAnyContent) return notes || null;

  const canExportStaticPdf = !showInteractivePlayer && Boolean(block.tab);

  return (
    <Card className={`${styles.refCard} ${hasReferenceTab ? '' : styles.refCardCompact}`}>
      <div className={styles.refHead}>
        <div>
          <h2 className={styles.refTitle}>
            {hasReferenceTab ? t('session.cuesTitle') : t('session.cuesOnlyTitle')}
          </h2>
          {subtitle && <p className={styles.refSub}>{subtitle}</p>}
        </div>

        {(canExportStaticPdf || block.songId) && (
          <div className={styles.refActions}>
            {canExportStaticPdf && (
              <Button
                variant="secondary"
                size="sm"
                icon="picture_as_pdf"
                onClick={() => void handleExportPdf()}
              >
                {t('ui.exportPdf')}
              </Button>
            )}
            {block.songId && (
              <Button
                variant="secondary"
                size="sm"
                icon="edit_note"
                onClick={() => setIsEditingTab((open) => !open)}
              >
                {isEditingTab ? t('common.cancel') : t(block.tab ? 'ui.editTab' : 'ui.pasteTab')}
              </Button>
            )}
          </div>
        )}
      </div>

      {notes}
      {!linked && <CueList cues={block.cues} />}

      {isEditingTab ? (
        <div className={styles.tabEditor}>
          <textarea
            rows={9}
            className={styles.tabTextarea}
            aria-label={t('ui.personalTab')}
            value={tabDraft}
            onChange={(e) => setTabDraft(e.target.value)}
            placeholder={t('ui.pasteOffline')}
          />
          <div className={styles.tabEditorActions}>
            <Button
              variant="primary"
              size="sm"
              icon="save"
              onClick={() => {
                onSavePersonalTab(tabDraft);
                setIsEditingTab(false);
              }}
            >
              {t('common.save')}
            </Button>
          </div>
        </div>
      ) : showInteractivePlayer ? (
        <TabPlayer
          key={playableBlockTrack.id}
          track={playableBlockTrack}
          songTitle={block.title}
          songSubtitle={block.subtitle}
          notes={block.cues}
          disableActivityTracking
          capo={block.tabCapo}
          practiceSpeed={
            block.tabSourceBpm
              ? {
                  ratio: bpm / block.tabSourceBpm,
                  onChange: (ratio) => onBpmChange(ratio * playableBlockTrack.bpm),
                }
              : undefined
          }
          onUpdateTrack={() => {
            // Read-only inside active session runner; edit via Routine Builder or Tab Builder
          }}
        />
      ) : block.tab ? (
        <pre className={`${styles.tabBlock} mono-tabular`} tabIndex={0}>
          {block.tab}
        </pre>
      ) : block.songId ? (
        <div className={styles.emptyTabHint}>{t('ui.emptyTab')}</div>
      ) : null}

      <ReferenceLinks links={block.links} />
    </Card>
  );
}
