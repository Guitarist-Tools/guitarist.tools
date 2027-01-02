import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { formatChordNote, formatChordSymbol, type ChordSpec, type Fret } from '../../domain/chordCatalog';
import { setRootless as applyRootless } from '../../domain/chordColors';
import { parseGrip } from '../../domain/chordGripPicker';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import type { HandSpanCalibration } from '../../domain/handSpan';
import type { FretCountOption } from '../../domain/modes/types';
import type { TabCursor } from '../../domain/tabBuilder';
import type { TabBar } from '../../domain/tabModel';
import {
  extractRevoiceContext,
  hasRevoiceTarget,
  pickDiceVoicing,
  rankRevoiceCandidates,
  type RevoiceCandidate,
} from '../../domain/tabRevoice';
import type { GuitarTuningConfig } from '../../domain/tuning';
import type { VoicingFamilyKind } from '../../domain/voicingFamily';
import { usePopoverDisclosure } from '../../hooks/usePopoverDisclosure';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { chordDiagram } from '../chords/chordDiagram';
import { ChordShapeThumbnail } from '../chords/ChordShapeThumbnail';
import {
  getFloatingViewportBounds,
  positionFloatingPopoverFallback,
} from './positionPopoverFallback';
import styles from './TabRevoicePopover.module.css';

export interface TabRevoicePopoverProps {
  readonly bars: readonly TabBar[];
  readonly cursor: TabCursor;
  readonly tuning: GuitarTuningConfig;
  readonly fretCount: FretCountOption;
  readonly handSpan?: HandSpanCalibration;
  readonly accidentalStyle: AccidentalStyle;
  readonly leftHanded: boolean;
  readonly openSignal?: number;
  readonly onAuditionChord: (pitches: readonly number[]) => void;
  readonly onStopAudition?: () => void;
  readonly onApplyRevoice: (nextSpec: ChordSpec, nextFrets: readonly Fret[], symbol: string) => void;
}

const FAMILY_LABELS: Readonly<Record<VoicingFamilyKind, TranslationKey>> = {
  drop2: 'tabRevoice.familyDrop2',
  drop3: 'tabRevoice.familyDrop3',
  shell: 'tabRevoice.familyShell',
  quartal: 'tabRevoice.familyQuartal',
};

function formatTopNoteBadge(midi: number, spec: ChordSpec, accidentalStyle: AccidentalStyle): string {
  const name = formatChordNote(((midi % 12) + 12) % 12, accidentalStyle, spec);
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

/**
 * Progressive-disclosure popover (`Revoice`) for revoicing the chord at the Tab Builder cursor
 * with melody pinning, Dice variety rolling, voicing-family filtering, live audition, and manual grip entry.
 */
export const TabRevoicePopover = memo(function TabRevoicePopover({
  bars,
  cursor,
  tuning,
  fretCount,
  handSpan,
  accidentalStyle,
  leftHanded,
  openSignal = 0,
  onAuditionChord,
  onStopAudition,
  onApplyRevoice,
}: TabRevoicePopoverProps) {
  const { t } = useI18n();
  const rawId = useId();
  const popId = `tab-revoice-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--${popId}-anchor`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const recentKeysRef = useRef<string[]>([]);
  const lastOpenSignalRef = useRef(openSignal);
  const onStopAuditionRef = useRef(onStopAudition);
  useEffect(() => {
    onStopAuditionRef.current = onStopAudition;
  }, [onStopAudition]);
  useEffect(() => () => {
    onStopAuditionRef.current?.();
  }, []);
  const isOpen = usePopoverDisclosure({ popoverRef: popRef, triggerRef, kind: 'dialog' });

  const [pinMelodyPref, setPinMelodyPref] = useState(true);
  const [rootless, setRootless] = useState(false);
  const [allowExtensions, setAllowExtensions] = useState(false);
  const [voicingFamily, setVoicingFamily] = useState<VoicingFamilyKind | ''>('');
  const [manualText, setManualText] = useState('');
  const [manualErrorState, setManualErrorState] = useState<{ key: string; message: string } | null>(null);
  const [selectedKeyState, setSelectedKeyState] = useState<{ key: string; candidateKey: string } | null>(null);
  const cursorKey = `${cursor.barIndex}:${cursor.stepInBar}`;
  const manualError = manualErrorState?.key === cursorKey ? manualErrorState.message : null;
  const setManualError = (message: string | null) => {
    setManualErrorState(message === null ? null : { key: cursorKey, message });
  };
  const selectedKey = selectedKeyState?.key === cursorKey ? selectedKeyState.candidateKey : null;

  const canOpen = useMemo(
    () => hasRevoiceTarget(bars[cursor.barIndex], cursor.stepInBar),
    [bars, cursor.barIndex, cursor.stepInBar],
  );

  const context = useMemo(
    () => (isOpen ? extractRevoiceContext(bars, cursor, tuning) : null),
    // Narrow to barIndex/stepInBar so string moves while closed or open do not rescan the score.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isOpen, bars, cursor.barIndex, cursor.stepInBar, tuning],
  );

  const pinMelody = context?.topMidi !== null && context?.topMidi !== undefined && pinMelodyPref;

  const candidates = useMemo(() => {
    if (!isOpen || !context) return [];
    return rankRevoiceCandidates(
      context,
      tuning,
      fretCount,
      handSpan,
      {
        pinMelody,
        rootless,
        allowExtensions,
        voicingFamily: voicingFamily || undefined,
        limit: 24,
      },
      accidentalStyle,
    );
  }, [
    accidentalStyle,
    allowExtensions,
    context,
    fretCount,
    handSpan,
    isOpen,
    pinMelody,
    rootless,
    tuning,
    voicingFamily,
  ]);

  const candidateDiagrams = useMemo(
    () => candidates.map((candidate) => chordDiagram(candidate.frets, tuning, {
      leftHanded,
      chord: candidate.spec,
      accidentalStyle,
    })),
    [accidentalStyle, candidates, leftHanded, tuning],
  );

  const selectedCandidate = useMemo(
    () => (selectedKey ? candidates.find((c) => c.key === selectedKey) ?? null : null),
    [candidates, selectedKey],
  );

  const filterResetKey = `${cursor.barIndex}:${cursor.stepInBar}:${pinMelody ? 1 : 0}:${rootless ? 1 : 0}:${allowExtensions ? 1 : 0}:${voicingFamily}`;
  useEffect(() => {
    recentKeysRef.current = [];
  }, [filterResetKey]);

  // Keep the open panel and scrollable candidate list strictly above mobile bottom nav.
  useViewportClearanceMaxHeight({
    active: isOpen,
    scrollContainerRef: listRef,
    surfaceRef: popRef,
    cssVarName: '--revoice-list-max-block-size',
    gapPx: 12,
    dependencyKey: `${filterResetKey}:${candidates.length}:${manualError ?? ''}`,
  });

  useEffect(() => {
    const pop = popRef.current;
    const btn = triggerRef.current;
    if (!isOpen || !pop || !btn) return;
    const applyBounds = () => {
      positionFloatingPopoverFallback(btn, pop);
      const bounds = getFloatingViewportBounds(8);
      const popRect = pop.getBoundingClientRect();
      const avail = Math.max(0, Math.floor(bounds.bottom - Math.max(bounds.top, popRect.top)));
      pop.style.setProperty('--revoice-panel-max-block-size', `${Math.min(avail, 576)}px`);
    };
    const raf = window.requestAnimationFrame(applyBounds);
    window.addEventListener('resize', applyBounds);
    window.addEventListener('scroll', applyBounds, { passive: true, capture: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', applyBounds);
    vv?.addEventListener('scroll', applyBounds);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', applyBounds);
      window.removeEventListener('scroll', applyBounds, { capture: true });
      vv?.removeEventListener('resize', applyBounds);
      vv?.removeEventListener('scroll', applyBounds);
      pop.style.removeProperty('--revoice-panel-max-block-size');
    };
  }, [isOpen, candidates.length]);

  const openOrToggle = (forceOpen = false) => {
    const pop = popRef.current as
      | (HTMLDivElement & { showPopover?: () => void; togglePopover?: () => void })
      | null;
    const btn = triggerRef.current;
    if (!pop || !btn || !canOpen) return;
    if (forceOpen) {
      if (!pop.matches(':popover-open')) pop.showPopover?.();
    } else {
      pop.togglePopover?.();
    }
    positionFloatingPopoverFallback(btn, pop);
  };

  useEffect(() => {
    if (openSignal > lastOpenSignalRef.current) {
      lastOpenSignalRef.current = openSignal;
      if (canOpen) openOrToggle(true);
    } else {
      lastOpenSignalRef.current = openSignal;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal, canOpen]);

  const closePopover = () => {
    const pop = popRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (pop?.matches(':popover-open')) pop.hidePopover?.();
  };

  useEffect(() => {
    if (isOpen && !context) {
      closePopover();
    }
  }, [isOpen, context]);

  const handleSelectCandidate = (candidate: RevoiceCandidate) => {
    setManualError(null);
    setManualText('');
    setSelectedKeyState({ key: cursorKey, candidateKey: candidate.key });
    if (recentKeysRef.current.at(-1) !== candidate.key) {
      const nonCurrentCount = candidates.filter((c) => !c.isCurrent).length;
      if (recentKeysRef.current.length >= Math.max(1, nonCurrentCount)) {
        recentKeysRef.current = [candidate.key];
      } else {
        recentKeysRef.current = [...recentKeysRef.current, candidate.key];
      }
    }
  };

  const handleDice = () => {
    if (!context) return;
    const picked = pickDiceVoicing(candidates, context.currentFrets, recentKeysRef.current);
    if (!picked) return;
    const nonCurrentCount = candidates.filter((c) => !c.isCurrent).length;
    if (recentKeysRef.current.length >= nonCurrentCount) {
      recentKeysRef.current = [picked.key];
    } else {
      recentKeysRef.current = [...recentKeysRef.current, picked.key];
    }
    setManualError(null);
    setManualText('');
    setSelectedKeyState({ key: cursorKey, candidateKey: picked.key });
    onAuditionChord(picked.pitches);
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-candidate-key]');
    if (rows) {
      for (const row of rows) {
        if (row.dataset.candidateKey === picked.key) {
          row.scrollIntoView({ block: 'nearest' });
          break;
        }
      }
    }
  };

  const handleApplySubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!context) return;
    if (manualText.trim().length > 0) {
      const normalizedSpec: ChordSpec = !rootless && context.spec.rootless
        ? { ...context.spec, rootless: undefined, inversion: 0 }
        : rootless && !context.spec.rootless
          ? applyRootless(context.spec, true)
          : context.spec;
      const result = parseGrip(manualText, normalizedSpec, tuning, fretCount, handSpan);
      if (result.error) {
        const msg = result.error === 'format'
          ? t('grip.format', { count: tuning.stringCount })
          : result.error === 'range'
            ? t('grip.range', { max: fretCount })
            : t(`grip.${result.error}`);
        setManualError(msg);
        return;
      }
      setManualError(null);
      const symbol = formatChordSymbol(normalizedSpec, accidentalStyle);
      onApplyRevoice(normalizedSpec, result.shape.frets, symbol);
      setManualText('');
      setSelectedKeyState(null);
      closePopover();
      return;
    }
    if (selectedCandidate && !selectedCandidate.isCurrent) {
      setManualError(null);
      onApplyRevoice(selectedCandidate.spec, selectedCandidate.frets, selectedCandidate.symbol);
      setSelectedKeyState(null);
      closePopover();
    }
  };

  const headerSymbol = context ? formatChordSymbol(context.spec, accidentalStyle) : '';
  const topNoteLabel = context?.topMidi !== null && context?.topMidi !== undefined
    ? formatTopNoteBadge(context.topMidi, context.spec, accidentalStyle)
    : null;
  const canDice = candidates.some((c) => !c.isCurrent);
  const canApply = manualText.trim().length > 0 || (selectedCandidate !== null && !selectedCandidate.isCurrent);

  return (
    <div className={styles.popoverWrap}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.triggerBtn}
        style={{ anchorName } as CSSProperties}
        disabled={!canOpen}
        aria-haspopup="dialog"
        aria-controls={popId}
        aria-expanded={isOpen}
        onClick={() => openOrToggle(false)}
        title={canOpen ? t('tabRevoice.buttonTitle') : t('tabRevoice.buttonDisabledTitle')}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          tune
        </span>
        <span>{t('tabRevoice.button')}</span>
      </button>

      <div
        ref={popRef}
        id={popId}
        role={isOpen ? 'dialog' : undefined}
        popover="auto"
        className={styles.panel}
        style={{ positionAnchor: anchorName } as CSSProperties}
        aria-label={isOpen ? t('tabRevoice.dialogAria') : undefined}
        onToggle={(e) => {
          if (!e.currentTarget.matches(':popover-open')) {
            setSelectedKeyState(null);
            setManualError(null);
            onStopAudition?.();
          }
        }}
      >
        {context && (
          <>
            <div className={styles.header}>
              <div className={styles.headerIdentity}>
                <h2 className={styles.chordTitle}>{headerSymbol}</h2>
                {topNoteLabel && pinMelody && (
                  <span className={styles.pinnedBadge}>
                    {t('tabRevoice.pinnedTop', { note: topNoteLabel })}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={styles.diceBtn}
                disabled={!canDice}
                onClick={handleDice}
                title={t('tabRevoice.diceTitle')}
              >
                <svg
                  className={styles.diceIcon}
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect
                    x="3"
                    y="3"
                    width="18"
                    height="18"
                    rx="3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                  <circle cx="16" cy="8" r="1.4" fill="currentColor" />
                  <circle cx="12" cy="12" r="1.4" fill="currentColor" />
                  <circle cx="8" cy="16" r="1.4" fill="currentColor" />
                  <circle cx="16" cy="16" r="1.4" fill="currentColor" />
                </svg>
                <span>{t('tabRevoice.dice')}</span>
              </button>
            </div>

            <div className={styles.filterGrid}>
              <button
                type="button"
                className={styles.filterChip}
                aria-pressed={pinMelody}
                disabled={context.topMidi === null}
                onClick={() => setPinMelodyPref((prev) => !prev)}
              >
                {t('tabRevoice.pinMelody')}
              </button>
              <button
                type="button"
                className={styles.filterChip}
                aria-pressed={rootless}
                onClick={() => setRootless((prev) => !prev)}
              >
                {t('tabRevoice.rootless')}
              </button>
              <button
                type="button"
                className={styles.filterChip}
                aria-pressed={allowExtensions}
                onClick={() => setAllowExtensions((prev) => !prev)}
              >
                {t('tabRevoice.extensions')}
              </button>
              <select
                className={styles.familySelect}
                aria-label={t('tabRevoice.family')}
                value={voicingFamily}
                onChange={(e) => setVoicingFamily(e.target.value as VoicingFamilyKind | '')}
              >
                <option value="">{t('tabRevoice.familyAll')}</option>
                <option value="drop2">{t('tabRevoice.familyDrop2')}</option>
                <option value="drop3">{t('tabRevoice.familyDrop3')}</option>
                <option value="shell">{t('tabRevoice.familyShell')}</option>
                <option value="quartal">{t('tabRevoice.familyQuartal')}</option>
              </select>
            </div>

            <div ref={listRef} className={styles.candidateList}>
              {candidates.length === 0 ? (
                <p className={styles.emptyState}>{t('tabRevoice.noCandidates')}</p>
              ) : (
                candidates.map((candidate, candidateIdx) => {
                  const diagram = candidateDiagrams[candidateIdx]!;
                  const isSelected = selectedCandidate?.key === candidate.key;
                  return (
                    <div
                      key={candidate.key}
                      data-candidate-key={candidate.key}
                      className={`${styles.candidateRow} ${candidate.isCurrent ? styles.candidateRowCurrent : ''} ${isSelected ? styles.candidateRowSelected : ''}`}
                    >
                      <button
                        type="button"
                        className={styles.candidateApplyBtn}
                        aria-pressed={isSelected}
                        aria-current={candidate.isCurrent ? 'true' : undefined}
                        title={t('tabRevoice.applyCandidateAria', {
                          symbol: candidate.symbol,
                          tab: candidate.tab,
                        })}
                        onClick={() => handleSelectCandidate(candidate)}
                      >
                        <span className={styles.thumbWrap}>
                          <ChordShapeThumbnail diagram={diagram} />
                        </span>
                        <span className={styles.candidateInfo}>
                          <span className={styles.candidateTopLine}>
                            <span className={styles.fretText}>{candidate.tab}</span>
                            {candidate.symbol !== headerSymbol && (
                              <span className={styles.candidateSymbol}>{candidate.symbol}</span>
                            )}
                          </span>
                          <span className={styles.candidateMetaRow}>
                            {candidate.isCurrent && (
                              <span className={`${styles.metaPill} ${styles.metaPillAccent}`}>
                                {t('tabRevoice.current')}
                              </span>
                            )}
                            <span className={styles.metaPill}>
                              {t('tabRevoice.bass', { note: candidate.bassNote })}
                            </span>
                            {candidate.families.map((fam) => (
                              <span key={fam.kind} className={styles.metaPill}>
                                {t(FAMILY_LABELS[fam.kind])}
                              </span>
                            ))}
                            {candidate.vGroup !== null && (
                              <span className={styles.metaPill}>V{candidate.vGroup}</span>
                            )}
                            <span className={styles.metaPill}>
                              {t('tabRevoice.motionDelta', { score: candidate.motionScore.toFixed(1) })}
                            </span>
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className={styles.auditionBtn}
                        aria-label={t('tabRevoice.auditionAria', { tab: candidate.tab })}
                        title={t('tabRevoice.auditionAria', { tab: candidate.tab })}
                        onClick={() => onAuditionChord(candidate.pitches)}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">
                          play_arrow
                        </span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className={styles.manualSection}>
              <form className={styles.manualForm} onSubmit={handleApplySubmit}>
                <input
                  type="text"
                  className={styles.manualInput}
                  aria-label={t('tabRevoice.manualLabel')}
                  placeholder={t('tabRevoice.manualPlaceholder')}
                  value={manualText}
                  onChange={(e) => {
                    setManualText(e.target.value);
                    if (selectedKey !== null) setSelectedKeyState(null);
                    if (manualError) setManualError(null);
                  }}
                />
                <button type="submit" className={styles.applyBtn} disabled={!canApply}>
                  {t('tabRevoice.manualApply')}
                </button>
              </form>
              <div className={styles.manualFeedback} role="alert">
                {manualError ?? ''}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
});
