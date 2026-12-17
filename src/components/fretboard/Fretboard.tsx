import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { NUM_FRETS } from '../../domain/music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { FretNote, FretNoteGetter } from '../../domain/caged';
import { I18nContext, useI18n } from '../../i18n/useI18n';
import { useFretMarkers } from '../../state/useTheme';
import { getPreferredScrollBehavior } from '../../utils/scrollBehavior';
import { FretMarker } from './FretMarker';
import styles from './Fretboard.module.css';

const FRET_WIDTH_PX = 38;
const NUT_WIDTH_PX = 44;
const TOOLTIP_GAP_PX = 8;
const TOOLTIP_VIEWPORT_MARGIN_PX = 8;
const TOOLTIP_FLIP_THRESHOLD_PX = 44;
const TOOLTIP_HIDE_DELAY_MS = 90;
const FOUR_STRING_DOUBLE_Y = ['25%', '75%'] as const;

interface ActiveNoteTooltip {
  readonly key: string;
  readonly text: string;
  readonly anchorCenterX: number;
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly placement: 'above' | 'below';
}

type PopoverCapableDiv = HTMLDivElement & {
  showPopover?: () => void;
  hidePopover?: () => void;
};

export interface FretboardProps {
  getNote: FretNoteGetter;
  tuning?: GuitarTuningConfig;
  numFrets?: number;
  /** Optional string-gauge visual offset (e.g. `+2` for bass strings). */
  gaugeOffset?: number;
  focusFret?: number;
  activeFretWindow?: readonly [number, number] | null;
  livePosition?: { stringIndex: number; fret: number } | null;
  ariaLabel?: string;
  /** Mirror the board horizontally (nut on the right, frets run right-to-left) for left-handed players. */
  leftHanded?: boolean;
}

function resolveNoteDotClasses(note: FretNote): string {
  const classes = [styles.noteDot];

  if (note.heatTone && note.heatLevel !== undefined) {
    const prefix = note.heatTone === 'outside' ? 'heatOut_' : 'heatIn_';
    classes.push(styles[`${prefix}${note.heatLevel}`] ?? '');
    if (note.variant === 'root') classes.push(styles.heatRootRing);
  } else if (note.tier && note.tier !== 'scale' && note.tier !== 'root') {
    classes.push(styles[`tier_${note.tier}`] ?? styles[`var_${note.variant}`] ?? '');
    if (note.status === 'hit') classes.push(styles.noteHit);
    if (note.status === 'wrong') classes.push(styles.noteWrong);
  } else {
    classes.push(styles[`var_${note.variant}`] ?? '');
    if (note.isPentatonic) classes.push(styles.pentatonic);
    if (note.isChordTone) classes.push(styles.chordTone);
    if (note.status === 'hit') classes.push(styles.noteHit);
    if (note.status === 'wrong') classes.push(styles.noteWrong);
  }

  return classes.filter(Boolean).join(' ');
}

function positionTooltipInViewport(el: HTMLDivElement, tip: ActiveNoteTooltip): void {
  const tipRect = el.getBoundingClientRect();
  const maxLeft = Math.max(TOOLTIP_VIEWPORT_MARGIN_PX, window.innerWidth - tipRect.width - TOOLTIP_VIEWPORT_MARGIN_PX);
  const clampedLeft = Math.min(
    Math.max(TOOLTIP_VIEWPORT_MARGIN_PX, tip.anchorCenterX - tipRect.width / 2),
    maxLeft,
  );
  const top =
    tip.placement === 'above'
      ? Math.max(TOOLTIP_VIEWPORT_MARGIN_PX, tip.anchorTop - tipRect.height - TOOLTIP_GAP_PX)
      : tip.anchorBottom + TOOLTIP_GAP_PX;

  el.style.left = `${Math.round(clampedLeft)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function computeFretScrollLeft(
  focusFret: number | undefined,
  numFrets: number,
  leftHanded: boolean,
  scrollWidth: number,
  clientWidth: number,
): number {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll === 0) return 0;
  if (focusFret === undefined) return leftHanded ? maxScroll : 0;

  const fretWidth = (scrollWidth - NUT_WIDTH_PX) / Math.max(1, numFrets);
  const centerX = leftHanded
    ? focusFret === 0
      ? scrollWidth - NUT_WIDTH_PX / 2
      : (numFrets - focusFret + 0.5) * fretWidth
    : focusFret === 0
      ? NUT_WIDTH_PX / 2
      : NUT_WIDTH_PX + (focusFret - 0.5) * fretWidth;

  return Math.max(0, Math.min(maxScroll, centerX - clientWidth / 2));
}

/** Keyboard-scrollable 22- or 24-fret 4- to 8-string fretboard synchronized to Studio Precision tokens. */
export const Fretboard = memo(function Fretboard({
  getNote,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  numFrets = NUM_FRETS,
  gaugeOffset = 0,
  focusFret,
  activeFretWindow = null,
  livePosition = null,
  ariaLabel,
  leftHanded = false,
}: FretboardProps) {
  const i18n = useContext(I18nContext);
  const resolvedAriaLabel = ariaLabel ?? (i18n ? i18n.t('fretboard.guitarAria') : 'Interactive guitar fretboard');
  const fretMarkers = useFretMarkers();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<PopoverCapableDiv | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const tooltipId = useId();
  const [activeTooltip, setActiveTooltip] = useState<ActiveNoteTooltip | null>(null);

  const frets = Array.from({ length: numFrets + 1 }, (_, i) => i);
  // Left-handed boards mirror horizontally (nut on the right); string order stays standard (high e top).
  const displayFrets = leftHanded ? [...frets].reverse() : frets;
  const stringLabels = getTuningStringLabels(tuning);
  const stringColLabel = i18n ? i18n.t('bass.drill.stringLabel') : 'String';
  const openFretLabel = i18n ? i18n.t('chords.editor.open') : 'Open';
  const formatFretHeader = (fret: number) =>
    fret === 0 ? openFretLabel : i18n ? i18n.t('chords.editor.fret', { fret }) : `Fret ${fret}`;
  const minBoardWidth = `calc(${numFrets} * var(--fret-min-width, ${FRET_WIDTH_PX}px) + 48px)`;

  const cancelScheduledHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const hideTooltipNow = useCallback(() => {
    cancelScheduledHide();
    setActiveTooltip(null);
  }, [cancelScheduledHide]);

  const scheduleTooltipHide = useCallback(() => {
    cancelScheduledHide();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setActiveTooltip(null);
    }, TOOLTIP_HIDE_DELAY_MS);
  }, [cancelScheduledHide]);

  const openNoteTooltip = useCallback(
    (noteKey: string, text: string, target: HTMLElement) => {
      cancelScheduledHide();
      const rect = target.getBoundingClientRect();
      setActiveTooltip({
        key: noteKey,
        text,
        anchorCenterX: rect.left + rect.width / 2,
        anchorTop: rect.top,
        anchorBottom: rect.bottom,
        placement: rect.top < TOOLTIP_FLIP_THRESHOLD_PX ? 'below' : 'above',
      });
    },
    [cancelScheduledHide],
  );

  useEffect(() => () => cancelScheduledHide(), [cancelScheduledHide]);

  // Promote active tooltip into the browser Top Layer (popover="hint") and clamp inside viewport
  useLayoutEffect(() => {
    const el = tooltipRef.current;
    if (!el) return;

    if (!activeTooltip) {
      if (typeof el.hidePopover === 'function') {
        try {
          if (el.matches(':popover-open')) el.hidePopover();
        } catch {
          // Ignore if already closed
        }
      }
      return;
    }

    if (typeof el.showPopover === 'function') {
      try {
        if (!el.matches(':popover-open')) el.showPopover();
      } catch {
        // Fallback to position: fixed when popover API is unavailable
      }
    }
    positionTooltipInViewport(el, activeTooltip);
  }, [activeTooltip]);

  // WCAG 1.4.13 dismissible via Escape without moving pointer/focus, and close on scroll
  useEffect(() => {
    if (!activeTooltip) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hideTooltipNow();
    };
    const scroller = scrollerRef.current;
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', hideTooltipNow, { passive: true, capture: true });
    scroller?.addEventListener('scroll', hideTooltipNow, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', hideTooltipNow, true);
      scroller?.removeEventListener('scroll', hideTooltipNow);
    };
  }, [activeTooltip, hideTooltipNow]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const targetPx = computeFretScrollLeft(focusFret, numFrets, leftHanded, el.scrollWidth, el.clientWidth);
    if (focusFret === undefined) {
      el.scrollLeft = targetPx;
    } else {
      el.scrollTo({ left: targetPx, behavior: getPreferredScrollBehavior() });
    }
  }, [focusFret, leftHanded, numFrets]);

  return (
    <div className={styles.scrollerFrame}>
      <div
        ref={scrollerRef}
        className={styles.scroller}
        role="region"
        tabIndex={0}
        aria-label={resolvedAriaLabel}
      >
        <div className={styles.boardFrame} style={{ minInlineSize: minBoardWidth }}>
          <div
            className={[styles.board, leftHanded ? styles.leftHanded : ''].filter(Boolean).join(' ')}
            style={{ '--string-count': tuning.stringCount } as CSSProperties}
          >
            <div className={styles.fretsLayer} aria-hidden="true">
              {displayFrets.map((fret) => {
                const inWindow =
                  activeFretWindow !== null && fret >= activeFretWindow[0] && fret <= activeFretWindow[1];
                return (
                  <div
                    key={fret}
                    className={[
                      styles.fretSlot,
                      fret === 0 ? styles.nutSlot : '',
                      inWindow ? styles.fretInWindow : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <FretMarker
                      className={styles.inlay}
                      fret={fret}
                      variant={fretMarkers}
                      leftHanded={leftHanded}
                      dotRadius="0.325rem"
                      sideY={0}
                      doubleY={tuning.stringCount === 4 ? FOUR_STRING_DOUBLE_Y : undefined}
                    />
                  </div>
                );
              })}
            </div>

            <div className={styles.stringsLayer} role="table" aria-label={resolvedAriaLabel}>
              <div className="sr-only" role="row">
                <span role="columnheader">{stringColLabel}</span>
                {displayFrets.map((fret) => (
                  <span key={fret} role="columnheader">
                    {formatFretHeader(fret)}
                  </span>
                ))}
              </div>
              {stringLabels.map((strLabel, sIdx) => (
                <div key={`${sIdx}-${strLabel}`} className={styles.stringRow} role="row">
                  <span className="sr-only" role="rowheader">
                    {strLabel}
                  </span>
                  <span
                    className={`${styles.stringLine} ${styles[`gauge_${Math.min(7, Math.max(0, sIdx + gaugeOffset))}`]}`}
                    aria-hidden="true"
                  />
                  {displayFrets.map((fret) => {
                    const midi = (tuning.midiNotes[sIdx] ?? 40) + fret;
                    const note = getNote(sIdx, fret, midi);
                    const isLive =
                      livePosition !== null && livePosition.stringIndex === sIdx && livePosition.fret === fret;
                    const noteKey = `${sIdx}-${fret}`;
                    const hasTooltip = Boolean(note?.tooltipDetail);
                    const isTooltipOwner = activeTooltip?.key === noteKey;

                    return (
                      <div
                        key={fret}
                        className={`${styles.cell} ${fret === 0 ? styles.openCell : ''}`}
                        role="cell"
                      >
                        {fret === 0 && !note && (
                          <span className={styles.openLabel} aria-hidden="true">
                            {strLabel}
                          </span>
                        )}
                        {note && hasTooltip && (
                          <span
                            className={`${styles.noteWrap} ${styles.noteInteractive}`}
                            role="img"
                            tabIndex={0}
                            aria-label={`${strLabel}, ${note.tooltipDetail}`}
                            aria-describedby={isTooltipOwner ? tooltipId : undefined}
                            onMouseEnter={(e) => openNoteTooltip(noteKey, note.tooltipDetail!, e.currentTarget)}
                            onMouseLeave={scheduleTooltipHide}
                            onFocus={(e) => openNoteTooltip(noteKey, note.tooltipDetail!, e.currentTarget)}
                            onBlur={hideTooltipNow}
                          >
                            <span className={resolveNoteDotClasses(note)} aria-hidden="true">
                              {note.label}
                            </span>
                          </span>
                        )}
                        {note && !hasTooltip && (
                          <span className={styles.noteWrap}>
                            <span
                              className={resolveNoteDotClasses(note)}
                              title={note.title}
                              aria-hidden={note.title ? 'true' : undefined}
                            >
                              {note.label}
                            </span>
                            {note.title && <span className="sr-only">{note.title}</span>}
                          </span>
                        )}
                        {isLive && <span className={styles.liveHalo} aria-hidden="true" />}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className={`${styles.fretNumbers} mono-tabular`} aria-hidden="true">
            {displayFrets.map((fret) => {
              const inWindow =
                activeFretWindow !== null && fret >= activeFretWindow[0] && fret <= activeFretWindow[1];
              return (
                <span
                  key={fret}
                  className={[
                    styles.fretNum,
                    fret === 0 ? styles.openNum : '',
                    inWindow ? styles.fretNumActive : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {fret === 0 ? '0' : fret}
                </span>
              );
            })}
          </div>
        </div>

        <div
          ref={tooltipRef}
          id={tooltipId}
          role="tooltip"
          {...({ popover: 'hint' } as Record<string, string>)}
          hidden={!activeTooltip}
          className={styles.noteTooltip}
          onMouseEnter={cancelScheduledHide}
          onMouseLeave={scheduleTooltipHide}
        >
          {activeTooltip?.text ?? ''}
        </div>
      </div>
    </div>
  );
});

export const FretboardLegend = memo(function FretboardLegend({
  showPentatonic,
  showChord,
  showBluesNote,
}: {
  showPentatonic: boolean;
  showChord: boolean;
  showBluesNote: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.legend}>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.var_root}`} /> {t('fretboard.root')}
      </span>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.var_scale}`} /> {t('fretboard.scaleNote')}
      </span>
      {showBluesNote && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_blue}`} /> {t('fretboard.blueNote')}
        </span>
      )}
      {showPentatonic && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_scale} ${styles.pentatonic}`} />{' '}
          {t('tools.pentatonic')}
        </span>
      )}
      {showChord && (
        <span className={styles.legendItem}>
          <span className={`${styles.swatch} ${styles.var_scale} ${styles.chordTone}`} />{' '}
          {t('fretboard.triad')}
        </span>
      )}
    </div>
  );
});

/** Legend for Scale Heatmap density tiers (in-scale cool-to-hot ramp + outside-scale crimson ramp). */
export const FretboardHeatmapLegend = memo(function FretboardHeatmapLegend() {
  const { t } = useI18n();
  return (
    <div className={styles.legend}>
      <span className={styles.legendItem}>
        <span className={`${styles.swatch} ${styles.heatIn_0}`} /> {t('heatmap.legendUnplayed')}
      </span>
      <span className={styles.legendItem}>
        <span className={styles.heatRamp} aria-hidden="true">
          <span className={`${styles.swatch} ${styles.heatIn_1}`} />
          <span className={`${styles.swatch} ${styles.heatIn_2}`} />
          <span className={`${styles.swatch} ${styles.heatIn_3}`} />
          <span className={`${styles.swatch} ${styles.heatIn_4}`} />
          <span className={`${styles.swatch} ${styles.heatIn_5}`} />
        </span>
        {t('heatmap.legendInScale')}
      </span>
      <span className={styles.legendItem}>
        <span className={styles.heatRamp} aria-hidden="true">
          <span className={`${styles.swatch} ${styles.heatOut_1}`} />
          <span className={`${styles.swatch} ${styles.heatOut_3}`} />
          <span className={`${styles.swatch} ${styles.heatOut_5}`} />
        </span>
        {t('heatmap.legendOutside')}
      </span>
      <span className={styles.legendItem}>{t('heatmap.legendHover')}</span>
    </div>
  );
});
