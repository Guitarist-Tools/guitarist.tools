import { useCallback, useId, useMemo, useState } from 'react';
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
import { filterBoilerplateSessionBlock, sessionBlockText } from './sessionBlockText';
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

function getSafeReferenceLinks(links?: WorkoutBlock['links']) {
  if (!Array.isArray(links) || links.length === 0) return [];
  return links.flatMap((link) => {
    if (!link || typeof link !== 'object') return [];
    const href = sanitizeReferenceUrl(link.url);
    const label = typeof link.label === 'string' ? link.label.trim() : '';
    return href && label ? [{ href, label }] : [];
  });
}

function ReferenceLinks({ safeLinks }: { readonly safeLinks: readonly { href: string; label: string }[] }) {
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
  const cuesBodyId = useId();
  const [isEditingTab, setIsEditingTab] = useState(false);
  const [tabDraft, setTabDraft] = useState(block.tab ?? '');
  const [cuesOpen, setCuesOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(`gt:session-cues:${block.id}`);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const toggleCuesOpen = useCallback(() => {
    setCuesOpen((prev) => {
      const next = !prev;
      try {
        if (next) localStorage.removeItem(`gt:session-cues:${block.id}`);
        else localStorage.setItem(`gt:session-cues:${block.id}`, 'false');
      } catch {
        // Disclosures still work when storage is disabled.
      }
      return next;
    });
  }, [block.id]);

  const showInteractivePlayer = !preferStaticTab && playableBlockTrack !== null;
  const hasReferenceTab = Boolean(showInteractivePlayer || block.tab || block.songId);
  const safeLinks = useMemo(() => getSafeReferenceLinks(block.links), [block.links]);
  const linked = block.libraryExerciseId;
  const defaultCueText = t('builder.defaultCue');
  const linkedText = sessionBlockText(block);
  const filteredText = useMemo(
    () => filterBoilerplateSessionBlock(block, defaultCueText),
    [block, defaultCueText],
  );
  const description = linked ? linkedText.description : '';
  const subtitle = linked ? linkedText.subtitle : filteredText.subtitle;
  const displayedCues = useMemo(
    () => (linked ? [] : filteredText.cues),
    [filteredText.cues, linked],
  );
  const isDirectTabBlock = block.widget?.type === 'tab';

  // StudySessionWidget owns linked study notes even while the score is loading.
  const notes = linked && block.widget?.type !== 'study' && (
    <ExerciseNotes key={linked} exerciseId={linked} description={description} />
  );
  const hasCollapsibleCues = Boolean(!linked && (displayedCues.length > 0 || subtitle));
  const hasAnyContent = isDirectTabBlock
    ? Boolean(hasReferenceTab || safeLinks.length > 0)
    : Boolean(hasCollapsibleCues || subtitle || hasReferenceTab || safeLinks.length > 0);

  const handleExportPdf = useCallback(async () => {
    const { exportTabDocumentToPdf } = await import('../../domain/pdf/exportTabPdf');
    const tuning = normalizeGuitarTuning(block.tabTuning ?? defaultGuitarTuning);
    await exportTabDocumentToPdf({
      title: block.title,
      subtitle,
      tuning: formatTuningSummary(tuning, savedTunings),
      guitarTuning: tuning,
      bpm,
      notes: displayedCues,
      tracks: [{ name: block.title, bpm, bars: [], rawAscii: block.tab }],
    });
  }, [block.tab, block.tabTuning, block.title, bpm, defaultGuitarTuning, displayedCues, savedTunings, subtitle]);

  if (!hasAnyContent) return notes || null;

  const canExportStaticPdf = !showInteractivePlayer && Boolean(block.tab);

  return (
    <Card className={`${styles.refCard} ${hasReferenceTab ? '' : styles.refCardCompact}`}>
      <div className={styles.refHead}>
        <div>
          {hasCollapsibleCues && !hasReferenceTab ? (
            <button
              type="button"
              className={styles.cuesToggle}
              aria-expanded={cuesOpen}
              aria-controls={cuesBodyId}
              onClick={toggleCuesOpen}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {cuesOpen ? 'expand_more' : 'chevron_right'}
              </span>
              <span className={styles.refTitle}>{t('session.cuesOnlyTitle')}</span>
            </button>
          ) : (
            <h2 className={styles.refTitle}>
              {hasReferenceTab ? t('session.cuesTitle') : t('session.cuesOnlyTitle')}
            </h2>
          )}
          {subtitle && (linked || hasReferenceTab || cuesOpen) && <p className={styles.refSub}>{subtitle}</p>}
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
      {!linked && !isDirectTabBlock && (
        hasCollapsibleCues && !hasReferenceTab ? (
          <div id={cuesBodyId} hidden={!cuesOpen} className={styles.cuesBody}>
            <CueList cues={displayedCues} />
          </div>
        ) : (
          <CueList cues={displayedCues} />
        )
      )}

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
          songSubtitle={subtitle}
          notes={displayedCues}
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

      <ReferenceLinks safeLinks={safeLinks} />
    </Card>
  );
}
