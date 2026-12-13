import { useId, useRef, type CSSProperties } from 'react';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import styles from './TabBuilder.module.css';

interface TabExportMenuProps {
  onExportPdf: () => void;
  onExportMusicXml: () => void;
  onCopyAscii: () => void;
}

/**
 * Compact Export popover menu consolidating PDF, Guitar Pro / MusicXML, and ASCII exports
 * out of the main Tab Editor header so primary controls stay uncluttered.
 */
export function TabExportMenu({
  onExportPdf,
  onExportMusicXml,
  onCopyAscii,
}: TabExportMenuProps) {
  const { t } = useI18n();
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `tab-export-${safeId}`;
  const anchorName = `--tab-export-anchor-${safeId}`;
  const btnWrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const isOpen = usePopoverDisclosure({ popoverRef, triggerRef, kind: 'menu' });

  const toggleMenu = () => {
    const pop = popoverRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!pop) return;
    if (pop.matches(':popover-open')) {
      pop.hidePopover?.();
      return;
    }
    const supportsAnchor =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('position-area: block-end');
    if (!supportsAnchor && btnWrapRef.current) {
      const rect = btnWrapRef.current.getBoundingClientRect();
      pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 240, rect.right - 220))}px`;
      pop.style.top = `${rect.bottom + 6}px`;
    }
    pop.showPopover?.();
  };

  const runAndClose = (action: () => void) => {
    const el = popoverRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (el?.matches(':popover-open')) el.hidePopover?.();
    action();
  };

  return (
    <div
      ref={btnWrapRef}
      className={styles.exportMenuWrap}
      style={{ anchorName } as CSSProperties}
    >
      <Button
        ref={triggerRef}
        variant="secondary"
        size="sm"
        icon="ios_share"
        aria-haspopup="menu"
        aria-controls={popoverId}
        aria-expanded={isOpen}
        onClick={toggleMenu}
        title={t('tabExport.title')}
      >
        {t('common.export')}
      </Button>

      <div
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        className={styles.exportPopover}
        style={{ positionAnchor: anchorName } as CSSProperties}
      >
        <div role="menu" aria-label={t('tabExport.menuAria')} className={styles.barContextMenuGroup}>
          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onClick={() => runAndClose(onExportPdf)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              picture_as_pdf
            </span>
            <span>{t('tabExport.pdf')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onClick={() => runAndClose(onExportMusicXml)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              code
            </span>
            <span>{t('tabExport.musicXml')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onClick={() => runAndClose(onCopyAscii)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              content_copy
            </span>
            <span>{t('tabExport.ascii')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
