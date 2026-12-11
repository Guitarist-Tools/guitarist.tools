import { useEffect, useId, useRef } from 'react';
import type { TabScoreIssue, TabScoreValidationReport } from '../../domain/tabValidation';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabBuilder.module.css';

export interface TabValidationPopoverProps {
  report: TabScoreValidationReport;
  openSignal: number;
  onJumpToIssue: (issue: TabScoreIssue) => void;
  onFixIssue: (issue: TabScoreIssue) => void;
  onFixAllSafe: () => void;
}

/**
 * Guitar Pro 8 `Check Score (F4)` live diagnostic pill + interactive repair inspector popover.
 * Shows zero clutter when clean (`✓`) and gives one-click Jump / Fix / Fix All Safe when issues exist.
 */
export function TabValidationPopover({
  report,
  openSignal,
  onJumpToIssue,
  onFixIssue,
  onFixAllSafe,
}: TabValidationPopoverProps) {
  const { t } = useI18n();
  const rawId = useId();
  const popId = `gp8-check-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${popId}-anchor`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const openOrToggle = (forceOpen = false) => {
    const pop = popRef.current as
      | (HTMLDivElement & { showPopover?: () => void; togglePopover?: () => void })
      | null;
    const btn = triggerRef.current;
    if (!pop || !btn) return;
    if (forceOpen) {
      if (!pop.matches(':popover-open')) pop.showPopover?.();
    } else {
      pop.togglePopover?.();
    }
    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');
    if (!supportsAnchor && pop.matches(':popover-open')) {
      const rect = btn.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, rect.right - popRect.width));
      const top = Math.min(window.innerHeight - popRect.height - 8, rect.bottom + 6);
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.max(8, top)}px`;
    }
  };

  useEffect(() => {
    if (openSignal > 0) {
      openOrToggle(true);
    }
  }, [openSignal]);

  const totalCount = report.issues.length;
  const hasErrors = report.errorCount > 0;
  const hasWarnings = report.warningCount > 0;
  const summary = totalCount === 0
    ? t('ui.scoreClean')
    : t('ui.scoreIssues', { errors: report.errorCount, warnings: report.warningCount });

  return (
    <div className={styles.popoverWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={[
          styles.tbBtn,
          styles.checkScoreBtn,
          hasErrors ? styles.checkScoreError : hasWarnings ? styles.checkScoreWarn : styles.checkScoreOk,
        ].join(' ')}
        style={{ anchorName } as React.CSSProperties}
        aria-haspopup="dialog"
        aria-controls={popId}
        onClick={() => openOrToggle(false)}
        title={`${t('ui.scoreCheck')} (F4) · ${summary}`}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {hasErrors ? 'error' : hasWarnings ? 'warning' : 'check_circle'}
        </span>
        <span className="mono-tabular">{totalCount === 0 ? 'OK' : totalCount}</span>
      </button>

      <div
        ref={popRef}
        id={popId}
        popover="auto"
        className={`${styles.gpPopoverPanel} ${styles.gpValidationPanel}`}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        aria-label={t('ui.scoreCheck')}
      >
        <div className={styles.gpValidationHeader}>
          <div>
            <div className={styles.gpPopHeading}>{t('ui.scoreCheck')} (F4)</div>
            {totalCount > 0 && <div className={styles.gpValidationSummary}>{summary}</div>}
          </div>
          {report.fixableCount > 0 && (
            <button
              type="button"
              className={`${styles.gpChip} ${styles.gpChipPrimary}`}
              onClick={onFixAllSafe}
            >
              {t('ui.fixSafe')} ({report.fixableCount})
            </button>
          )}
        </div>

        {totalCount === 0 ? (
          <div className={styles.gpValidationClean}>
            <span className="material-symbols-outlined" aria-hidden="true">
              verified
            </span>
            <span>{summary}</span>
          </div>
        ) : (
          <ul className={styles.gpIssueList}>
            {report.issues.slice(0, 40).map((issue) => (
              <li key={issue.id} className={styles.gpIssueRow}>
                <span
                  className={`material-symbols-outlined ${
                    issue.severity === 'error' ? styles.issueIconErr : styles.issueIconWarn
                  }`}
                  aria-hidden="true"
                >
                  {issue.severity === 'error' ? 'error' : 'warning'}
                </span>
                <span className={styles.gpIssueText}>{issue.message}</span>
                <div className={styles.gpIssueActions}>
                  <button
                    type="button"
                    className={styles.gpChip}
                    onClick={() => onJumpToIssue(issue)}
                  >
                    {t('today.jump')}
                  </button>
                  {issue.fixable && (
                    <button
                      type="button"
                      className={`${styles.gpChip} ${styles.gpChipPrimary}`}
                      onClick={() => onFixIssue(issue)}
                    >
                      {issue.fixLabel ?? t('ui.fix')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
