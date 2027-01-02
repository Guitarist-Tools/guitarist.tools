import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TabBar, TabColumn, TabNote } from '../../domain/tabModel';
import type { NoteMatchStatus } from '../../domain/tabMatcher';
import {
  computeBarColumnGeometry,
  measureInsets,
  measureNoteBounds,
  TAB_STAFF_PADDING_PX,
  resolveColumnIndexFromRatio,
  type TabStaffLayout,
  type TabTieNeighbors,
} from '../../domain/tabSheetLayout';
import type { TabCursor } from '../../domain/tabBuilder';
import { formatNoteFretGlyph, tabTechniqueSpans } from '../../domain/tabArticulationGeometry';
import { areStaffLayoutsEqual } from '../../domain/tabStaffLayout';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabEndingRow, TabRepeatBarlines } from '../tabs/TabRepeats';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import { TabStaffMeasure } from '../tabs/TabStaff';
import { handleTabContextMenu } from './tabContextMenu';
import styles from './TabBuilder.module.css';

const EDITOR_STAFF_ROW_HEIGHT_PX = 15.2; // matches --ed-row: 0.95rem

interface InlineBarLabelInputProps {
  barNumber: number;
  initialValue: string;
  onCommit: (nextLabel: string) => void;
  onCancel: () => void;
}

function InlineBarLabelInput({
  barNumber,
  initialValue,
  onCommit,
  onCancel,
}: InlineBarLabelInputProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className={styles.inlineLabelInput}
      value={draft}
      placeholder={t('tabMeasure.sectionLabelPlaceholder')}
      aria-label={t('tabMeasure.barLabelAria', { bar: barNumber })}
      onChange={(e) => setDraft(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit(draft.trim());
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!cancelledRef.current) {
          onCommit(draft.trim());
        }
      }}
    />
  );
}

interface InlineBarTempoInputProps {
  barNumber: number;
  initialValue: number;
  onCommit: (nextBpm: number | undefined) => void;
  onCancel: () => void;
}

function InlineBarTempoInput({
  barNumber,
  initialValue,
  onCommit,
  onCancel,
}: InlineBarTempoInputProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(String(initialValue));
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      onCommit(undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 280) {
      onCommit(Math.round(parsed));
    } else {
      onCancel();
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      className={`${styles.inlineTempoInput} mono-tabular`}
      value={draft}
      placeholder="BPM"
      aria-label={t('tabMeasure.barTempoAria', { bar: barNumber })}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          commitDraft();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!cancelledRef.current) {
          commitDraft();
        }
      }}
    />
  );
}

export interface TabBuilderMeasureProps extends TabTieNeighbors {
  canvasId: string;
  bar: TabBar;
  prevBar: TabBar | null;
  nextVolta?: number;
  hasEndingRow: boolean;
  staff?: TabStaffLayout;
  nextBarFirstCol: TabColumn | undefined;
  baseBpm: number;
  stringLabels: readonly string[];
  stringCount: number;
  barWidthPx: number;
  leadPadPx?: number;
  zoom?: number;
  studyRowHeight?: number;
  hasArticulations: boolean;
  hasTabArticulations?: boolean;
  isLastBar: boolean;
  isSelectedBar: boolean;
  timeSigChanged: boolean;
  staffTimeSignature?: string;
  cursorStep: number;
  cursorString: number;
  playStep?: number;
  isPlayingBar?: boolean;
  selectionStartStep: number;
  selectionEndStep: number;
  loopOnly?: boolean;
  loopStartStep?: number;
  loopEndStep?: number;
  loopSliderMax?: number;
  loopStartValue?: number;
  loopEndValue?: number;
  loopStartText?: string;
  loopEndText?: string;
  isInvalidBar: boolean;
  validationBadge: string | undefined;
  validationMessage: string | undefined;
  isEditingLabel: boolean;
  isEditingTempo: boolean;
  matchMap: Readonly<Record<string, NoteMatchStatus>> | undefined;
  onCellPointerDown: (e: ReactPointerEvent<HTMLButtonElement>, cell: TabCursor) => void;
  onCellClick: (e: ReactMouseEvent<HTMLButtonElement>, cell: TabCursor) => void;
  onLoopHandlePointerDown?: (edge: 'start' | 'end', e: ReactPointerEvent<HTMLButtonElement>) => void;
  onAdjustLoopHandle?: (edge: 'start' | 'end', key: string) => void;
  onSeekPlayCursor: (pos: { bar: number; step: number }) => void;
  onEditBarLabel: (barIndex: number) => void;
  onCommitBarLabel: (barIndex: number, section: string) => void;
  onCancelBarLabel: () => void;
  onEditBarTempo: (barIndex: number) => void;
  onCommitBarTempo: (barIndex: number, bpm: number | undefined) => void;
  onCancelBarTempo: () => void;
  onBarContextMenu: (barIndex: number, x: number, y: number) => void;
  onInspectBarValidation?: (barIndex: number) => void;
}

/**
 * Memoized single measure in the interactive Tab Editor canvas.
 * Receives bar-local primitive state so keystrokes and playhead steps only re-render 1–2 affected bars.
 */
export const TabBuilderMeasure = memo(function TabBuilderMeasure({
  canvasId,
  bar,
  prevBar,
  nextVolta,
  hasEndingRow,
  staff,
  nextBarFirstCol,
  baseBpm,
  stringLabels,
  stringCount,
  barWidthPx,
  leadPadPx: staffLead,
  zoom = 1,
  studyRowHeight,
  hasArticulations,
  hasTabArticulations = false,
  isLastBar,
  isSelectedBar,
  timeSigChanged,
  staffTimeSignature,
  cursorStep,
  cursorString,
  playStep = -1,
  isPlayingBar = false,
  selectionStartStep,
  selectionEndStep,
  loopOnly,
  loopStartStep,
  loopEndStep,
  loopSliderMax = 0,
  loopStartValue = 0,
  loopEndValue = 0,
  loopStartText = '',
  loopEndText = '',
  isInvalidBar,
  validationBadge,
  validationMessage,
  isEditingLabel,
  isEditingTempo,
  matchMap,
  onCellPointerDown,
  onCellClick,
  onLoopHandlePointerDown,
  onAdjustLoopHandle,
  onSeekPlayCursor,
  onEditBarLabel,
  onCommitBarLabel,
  onCancelBarLabel,
  onEditBarTempo,
  onCommitBarTempo,
  onCancelBarTempo,
  onBarContextMenu,
  onInspectBarValidation,
  ...tieNeighbors
}: TabBuilderMeasureProps) {
  const { t } = useI18n();
  const { leadPadPx, trailPadPx } = measureInsets(bar, zoom, staffLead);
  const { width: noteWidth } = measureNoteBounds({ left: 0, width: barWidthPx }, leadPadPx, trailPadPx);
  const barColGeom = useMemo(
    () => computeBarColumnGeometry(bar.columns, noteWidth),
    [bar.columns, noteWidth],
  );
  const colGrid = useMemo(
    () => ({ gridTemplateColumns: barColGeom.gridTemplateColumns }),
    [barColGeom.gridTemplateColumns],
  );
  const colEdges = barColGeom.normalizedEdges;
  const beatSteps = Math.max(1, Math.round(bar.stepsPerBar / (bar.beats ?? 4)));

  const handleScrubPlayCursor = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { left, width } = measureNoteBounds(rect, leadPadPx, trailPadPx);
    const ratio = Math.max(0, Math.min(0.9999, (e.clientX - left) / width));
    const stepInBar =
      colEdges.length > 0
        ? resolveColumnIndexFromRatio(colEdges, ratio)
        : Math.floor(ratio * Math.max(1, bar.stepsPerBar));
    onSeekPlayCursor({ bar: bar.index, step: stepInBar });
  };

  const { pmSpans, letRingSpans } = useMemo(() => tabTechniqueSpans(bar.columns), [bar.columns]);
  const barNum = bar.barNumber ?? bar.index + 1;
  const showTab = staff?.scoreView !== 'staff';
  const cellLabel = (col: TabColumn, stringIndex: number, note?: TabNote) => {
    const position = {
      bar: barNum,
      step: col.stepInBar + 1,
      string: stringLabels[stringIndex] ?? stringIndex + 1,
    };
    if (note) return t('tabMeasure.cellFretAria', { ...position, fret: note.fret });
    return t(col.restDurationSteps ? 'tabMeasure.cellRestAria' : 'tabMeasure.cellEmptyAria', position);
  };
  const hasLyrics = useMemo(() => bar.columns.some((c) => Boolean(c.lyric)), [bar.columns]);
  const roadmapLabel = bar.roadmap
    ? ({
        segno: '𝄋',
        coda: '⊕',
        'to-coda': 'To ⊕',
        'ds-al-coda': 'D.S. al ⊕',
        'dc-al-coda': 'D.C. al ⊕',
        'ds-al-fine': 'D.S. al Fine',
        'dc-al-fine': 'D.C. al Fine',
        fine: 'Fine',
      } as const)[bar.roadmap]
    : null;

  const handleMeasureContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    handleTabContextMenu(event, (x, y) => onBarContextMenu(bar.index, x, y), 24);
  };

  const hasLoopStartHandle = loopStartStep !== undefined;
  const hasLoopEndHandle = loopEndStep !== undefined;
  const hasInterStaffGap = Boolean(staff?.scoreView === 'both' && hasTabArticulations);
  const interStaffGapPx = hasInterStaffGap ? (studyRowHeight ? 48 : 37.6) * zoom : 0;

  return (
    <div
      style={leadPadPx || trailPadPx ? ({
        '--staff-lead': `${leadPadPx}px`,
        '--staff-trail': `${trailPadPx}px`,
      } as CSSProperties) : undefined}
      className={[
        styles.measure,
        hasLoopStartHandle || hasLoopEndHandle ? styles.measureHasLoopHandle : '',
        isLastBar ? styles.measureFinal : '',
        bar.doubleBarline ? styles.measureDoubleBarline : '',
        isSelectedBar ? styles.measureSelected : '',
        isInvalidBar ? styles.measureInvalid : '',
        bar.repeatEnd ? styles.measureRepeatEnd : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onContextMenu={handleMeasureContextMenu}
      onPointerUp={handleMeasureContextMenu}
    >
      <div
        className={`${styles.measureMetaRow} ${styles.playScrubZone}`}
        onClick={handleScrubPlayCursor}
        title={t('tabMeasure.scrubTitle')}
      >
        <span className={`${styles.measureNum} mono-tabular`}>{barNum}</span>

        {isEditingLabel ? (
          <InlineBarLabelInput
            key={`label-edit-${bar.index}`}
            barNumber={barNum}
            initialValue={bar.section ?? ''}
            onCommit={(nextSection) => onCommitBarLabel(bar.index, nextSection)}
            onCancel={onCancelBarLabel}
          />
        ) : bar.section ? (
          <button
            type="button"
            className={styles.measureSectionBtn}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onEditBarLabel(bar.index);
            }}
            title={t('tabMeasure.editLabelTitle', { bar: barNum })}
          >
            {bar.section}
          </button>
        ) : (
          <button
            type="button"
            tabIndex={isSelectedBar ? 0 : -1}
            className={`${styles.addBarLabelBtn} ${isSelectedBar ? styles.addBarLabelVisible : ''}`}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onEditBarLabel(bar.index);
            }}
            title={t('tabMeasure.addLabelTitle', { bar: barNum })}
          >
            {t('tabMeasure.addLabelBtn')}
          </button>
        )}

        {isEditingTempo ? (
          <InlineBarTempoInput
            key={`tempo-edit-${bar.index}`}
            barNumber={barNum}
            initialValue={bar.bpm ?? baseBpm}
            onCommit={(nextBpm) => onCommitBarTempo(bar.index, nextBpm)}
            onCancel={onCancelBarTempo}
          />
        ) : bar.bpm ? (
          <button
            type="button"
            className={`${styles.measureTempoBtn} mono-tabular`}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onEditBarTempo(bar.index);
            }}
            title={t('tabMeasure.tempoChangeTitle', { bpm: bar.bpm })}
          >
            ♩={bar.bpm}
          </button>
        ) : null}

        {timeSigChanged && (
          <span className={`${styles.measureTimeBadge} mono-tabular`}>
            {bar.beats ?? 4}/{bar.beatType ?? 4}
          </span>
        )}
        {!timeSigChanged && staffTimeSignature && (
          <span className="sr-only">{staffTimeSignature}</span>
        )}

        {bar.keySignature && (
          <span className={styles.measureGpBadge} title={t('tabMeasure.keyTitle', { key: bar.keySignature })}>
            {t('tabMeasure.keyBadge', { key: bar.keySignature })}
          </span>
        )}

        {bar.anacrusis && (
          <span className={styles.measureGpBadge} title={t('tabMeasure.pickupTitle')}>
            {t('tabTools.pickup')}
          </span>
        )}

        {bar.freeTime && (
          <span className={styles.measureGpBadge} title={t('tabMeasure.freeTimeTitle')}>
            {t('tabMeasure.freeBadge')}
          </span>
        )}

        {bar.tripletFeel && bar.tripletFeel !== 'none' && (
          <span className={styles.measureGpBadge} title={t('tabMeasure.swingTitle', { feel: bar.tripletFeel })}>
            {t('tabMeasure.swingBadge', { feel: bar.tripletFeel })}
          </span>
        )}

        {bar.tempoRamp && (
          <span className={`${styles.measureGpBadge} ${styles.measureItalicBadge}`} title={bar.tempoRamp === 'rit' ? t('tabMeasure.ritTitle') : t('tabMeasure.accelTitle')}>
            {bar.tempoRamp}.
          </span>
        )}

        {bar.fermata && (
          <span className={styles.measureGpBadge} title={t('tabMeasure.fermataTitle')}>
            𝄐
          </span>
        )}

        {roadmapLabel && (
          <span className={styles.measureRoadmapBadge} title={t('tabMeasure.roadmapTitle', { label: roadmapLabel })}>
            {roadmapLabel}
          </span>
        )}

        {isInvalidBar && (validationBadge || validationMessage) && (
          <button
            type="button"
            className={styles.measureErrorIcon}
            aria-label={validationMessage ?? t('tabMeasure.exceedsCapacity')}
            data-tooltip={validationMessage ?? t('tabMeasure.exceedsCapacity')}
            title={validationMessage ?? t('tabMeasure.exceedsCapacity')}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onInspectBarValidation?.(bar.index);
            }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              warning
            </span>
          </button>
        )}
      </div>

      {hasEndingRow && (
        <TabEndingRow bar={bar} previous={prevBar?.volta} next={nextVolta} zoom={zoom} />
      )}
      {hasArticulations && (
        <div
          className={`${styles.measureArtBand} ${styles.playScrubZone}`}
          onClick={handleScrubPlayCursor}
          title={t('tabMeasure.scrubTitle')}
        >
          {studyRowHeight && <div className={styles.pickGrid} style={colGrid} aria-hidden="true">
            {bar.columns.map(column => <span key={column.id}>
              {column.pickStroke === 'down' ? '⊓' : column.pickStroke === 'up' ? 'V' : ''}
            </span>)}
          </div>}
        </div>
      )}

      <div
        className={[
          styles.measureStaff,
          bar.columns.length === 0 && selectionStartStep >= 0 ? styles.measureStaffSelected : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-bar-staff="true"
        data-playhead={isPlayingBar || undefined}
        data-bar-playhead={isPlayingBar || undefined}
        data-bar-idx={bar.index}
        data-steps={bar.stepsPerBar}
        data-score-view={staff?.scoreView}
        data-staff-lead={leadPadPx || undefined}
        data-staff-trail={trailPadPx || undefined}
        style={
          staff
            ? ({
                '--notation-height': staff.heightPx + 'px',
                ...(hasInterStaffGap
                  ? {
                      '--tab-art-gap': studyRowHeight
                        ? 'calc(48px * var(--tab-zoom, 1))'
                        : 'calc(2.35rem * var(--tab-zoom, 1))',
                    }
                  : undefined),
              } as CSSProperties)
            : undefined
        }
      >
        {showTab && (bar.repeatStart || bar.repeatEnd) && (
          <TabRepeatBarlines bar={bar} strings={stringLabels.length} zoom={zoom} />
        )}
        {staff && (
          <>
            <TabStaffMeasure
              bar={bar}
              staff={staff}
              geometry={barColGeom}
              prevBar={prevBar}
              {...tieNeighbors}
              nextBarFirstCol={nextBarFirstCol}
              isLastBar={isLastBar}
              leadPadPx={leadPadPx}
            />
            {hasInterStaffGap && <div className={styles.interStaffArtGap} aria-hidden="true" />}
            <div className={styles.staffCells} style={colGrid}>
              {bar.columns.map((col) => {
                // The highest pitch of a voicing can be on a lower string.
                const top = col.notes.reduce<TabNote | undefined>(
                  (best, note) => !note.dead && (!best || note.midiNote > best.midiNote) ? note : best,
                  undefined,
                ) ?? col.notes[0];
                const cell = {
                  barIndex: bar.index,
                  stepInBar: col.stepInBar,
                  stringIndex: top?.stringIndex ?? 0,
                };
                const isCursor = cursorStep === col.stepInBar;
                const activeString = isCursor && !showTab ? cursorString : cell.stringIndex;
                const note = activeString === top?.stringIndex
                  ? top
                  : col.notes.find(n => n.stringIndex === activeString);
                return (
                  <button
                    type="button"
                    key={col.id}
                    id={showTab ? undefined : `${canvasId}-cell-${bar.index}-${col.stepInBar}-${activeString}`}
                    data-staff-step={col.stepInBar}
                    tabIndex={-1}
                    className={`${styles.cellBtn} ${isCursor ? styles.cellCursor : ''}`}
                    onPointerDown={e => onCellPointerDown(e, cell)}
                    onClick={e => onCellClick(e, cell)}
                    aria-label={showTab
                      ? t('tabs.barStepLabel', { bar: barNum, step: col.stepInBar + 1 })
                      : cellLabel(col, activeString, note)}
                  >
                    {isCursor && !showTab && (
                      <span className={styles.staffCursorString} aria-hidden="true">{cursorString + 1}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <TabArticulationOverlay
          labelsOnly={!showTab}
          labelOffsetPx={showTab && staff ? staff.heightPx + interStaffGapPx : 0}
          bar={bar}
          prevBar={prevBar}
          {...tieNeighbors}
          nextBarFirstCol={nextBarFirstCol}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={TAB_STAFF_PADDING_PX}
          leadingPaddingPx={leadPadPx}
          trailingPaddingPx={trailPadPx}
          rowHeightPx={(studyRowHeight ?? EDITOR_STAFF_ROW_HEIGHT_PX) * zoom}
          zoom={(studyRowHeight ? 1.3 : 1) * zoom}
          stringCount={stringCount}
          className={styles.articulationOverlaySvg}
        />

        <div className={styles.colOverlayGrid} style={colGrid} aria-hidden="true">
          {bar.columns.map((col) => {
            const isPlayingCol = playStep === col.stepInBar;
            const isBeatStart = col.stepInBar > 0 && col.stepInBar % beatSteps === 0;
            const isInRange =
              selectionStartStep >= 0 &&
              col.stepInBar >= selectionStartStep &&
              col.stepInBar <= selectionEndStep;
            const matchStatus = matchMap?.[col.id];
            return (
              <div
                key={col.id}
                data-play-lane={col.stepInBar}
                className={[
                  styles.colLane,
                  isBeatStart ? styles.colBeatGuide : '',
                  isInRange ? (loopOnly ? styles.colLooped : styles.colSelected) : '',
                  isPlayingCol ? styles.colPlaying : '',
                  matchStatus === 'hit' ? styles.colHit : '',
                  matchStatus === 'miss' ? styles.colMiss : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            );
          })}
        </div>

        {showTab && stringLabels.map((strLabel, sIdx) => (
          <div key={`${sIdx}-${strLabel}`} data-tab-strings className={styles.stringRow}>
            <div className={styles.stringCells} style={colGrid}>
              {bar.columns.map((col) => {
                const note = col.notes.find((n) => n.stringIndex === sIdx);
                const isCursor = cursorStep === col.stepInBar && cursorString === sIdx;
                const isPlayingNote = playStep === col.stepInBar && Boolean(note);
                const matchStatus = note ? matchMap?.[col.id] : undefined;

                return (
                  <button
                    key={`${col.id}-${sIdx}`}
                    id={`${canvasId}-cell-${bar.index}-${col.stepInBar}-${sIdx}`}
                    data-play-note-step={note ? col.stepInBar : undefined}
                    type="button"
                    tabIndex={-1}
                    className={[
                      styles.cellBtn,
                      'mono-tabular',
                      isCursor ? styles.cellCursor : '',
                      note ? styles.cellHasNote : '',
                      note?.tied ? styles.cellTied : '',
                      note?.ghost ? styles.cellGhost : '',
                      note?.accent || note?.heavyAccent ? styles.cellAccent : '',
                      note?.grace ? styles.cellGrace : '',
                      isPlayingNote ? styles.cellPlaying : '',
                      matchStatus === 'hit' ? styles.cellHit : '',
                      matchStatus === 'miss' ? styles.cellMiss : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onPointerDown={(e) =>
                      onCellPointerDown(e, {
                        barIndex: bar.index,
                        stepInBar: col.stepInBar,
                        stringIndex: sIdx,
                      })
                    }
                    onClick={(e) =>
                      onCellClick(e, {
                        barIndex: bar.index,
                        stepInBar: col.stepInBar,
                        stringIndex: sIdx,
                      })
                    }
                    aria-label={cellLabel(col, sIdx, note)}
                  >
                    {note ? (
                      <span className={styles.fretGlyph}>
                        {formatNoteFretGlyph(note)}
                        {note.finger && <sup className={styles.fingerSub}>{note.finger}</sup>}
                      </span>
                    ) : isCursor ? (
                      <span className={styles.cursorDot}>·</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {(hasLoopStartHandle || hasLoopEndHandle) && (
          <div className={styles.loopHandlesOverlay} style={bar.columns.length > 0 ? colGrid : undefined}>
            {bar.columns.length === 0 ? (
              <div className={styles.loopHandleSlot}>
                {hasLoopStartHandle && (
                  <button
                    type="button"
                    role="slider"
                    data-loop-handle="start"
                    className={`${styles.loopHandle} ${styles.loopHandleStart}`}
                    aria-label={t('tabMeasure.loopStartAria')}
                    aria-valuemin={0}
                    aria-valuemax={loopEndValue}
                    aria-valuenow={loopStartValue}
                    aria-valuetext={loopStartText}
                    title={t('tabMeasure.loopStartTitle')}
                    onPointerDown={(e) => onLoopHandlePointerDown?.('start', e)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      onAdjustLoopHandle?.('start', e.key);
                    }}
                  />
                )}
                {hasLoopEndHandle && (
                  <button
                    type="button"
                    role="slider"
                    data-loop-handle="end"
                    className={`${styles.loopHandle} ${styles.loopHandleEnd}`}
                    aria-label={t('tabMeasure.loopEndAria')}
                    aria-valuemin={loopStartValue}
                    aria-valuemax={loopSliderMax}
                    aria-valuenow={loopEndValue}
                    aria-valuetext={loopEndText}
                    title={t('tabMeasure.loopEndTitle')}
                    onPointerDown={(e) => onLoopHandlePointerDown?.('end', e)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      onAdjustLoopHandle?.('end', e.key);
                    }}
                  />
                )}
              </div>
            ) : (() => {
              // Sparse imported bars can begin or end with an unprinted rest.
              const firstColStep = bar.columns[0]!.stepInBar;
              const lastColStep = bar.columns[bar.columns.length - 1]!.stepInBar;
              const effectiveStart = loopStartStep !== undefined ? Math.min(loopStartStep, lastColStep) : -1;
              const effectiveEnd = loopEndStep !== undefined ? Math.max(loopEndStep, firstColStep) : -1;
              return bar.columns.map((col, i) => {
                const isLoopStart = hasLoopStartHandle && loopStartStep !== undefined &&
                  col.stepInBar >= effectiveStart && (bar.columns[i - 1]?.stepInBar ?? -1) < effectiveStart;
                const isLoopEnd = hasLoopEndHandle && loopEndStep !== undefined &&
                  col.stepInBar <= effectiveEnd && (bar.columns[i + 1]?.stepInBar ?? Infinity) > effectiveEnd;
                return (
                  <div key={`lh-${col.id}`} className={styles.loopHandleSlot}>
                    {isLoopStart && (
                      <button
                        type="button"
                        role="slider"
                        data-loop-handle="start"
                        className={`${styles.loopHandle} ${styles.loopHandleStart}`}
                        aria-label={t('tabMeasure.loopStartAria')}
                        aria-valuemin={0}
                        aria-valuemax={loopEndValue}
                        aria-valuenow={loopStartValue}
                        aria-valuetext={loopStartText}
                        title={t('tabMeasure.loopStartTitle')}
                        onPointerDown={(e) => onLoopHandlePointerDown?.('start', e)}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                            return;
                          }
                          e.preventDefault();
                          e.stopPropagation();
                          onAdjustLoopHandle?.('start', e.key);
                        }}
                      />
                    )}
                    {isLoopEnd && (
                      <button
                        type="button"
                        role="slider"
                        data-loop-handle="end"
                        className={`${styles.loopHandle} ${styles.loopHandleEnd}`}
                        aria-label={t('tabMeasure.loopEndAria')}
                        aria-valuemin={loopStartValue}
                        aria-valuemax={loopSliderMax}
                        aria-valuenow={loopEndValue}
                        aria-valuetext={loopEndText}
                        title={t('tabMeasure.loopEndTitle')}
                        onPointerDown={(e) => onLoopHandlePointerDown?.('end', e)}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                            return;
                          }
                          e.preventDefault();
                          e.stopPropagation();
                          onAdjustLoopHandle?.('end', e.key);
                        }}
                      />
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}
      </div>

      <div
        className={`${styles.measureFooter} ${styles.playScrubZone}`}
        onClick={handleScrubPlayCursor}
        title={t('tabMeasure.scrubTitle')}
      >
        {showTab && <TabRhythmSvg
          columns={bar.columns}
          stepsPerBar={bar.stepsPerBar}
          beats={bar.beats}
          beatType={bar.beatType}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={TAB_STAFF_PADDING_PX}
          leadingPaddingPx={leadPadPx}
          trailingPaddingPx={trailPadPx}
          zoom={(studyRowHeight ? 1.2 : 1) * zoom}
          showPickStrokes={!studyRowHeight}
          className={styles.rhythmSvg}
        />}
        {pmSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGrid} aria-hidden="true">
            {pmSpans.map((span) => (
              <div
                key={`${span.start}-${span.end}`}
                className={`${styles.pmRail} mono-tabular`}
                style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
              >
                <span>{studyRowHeight ? 'PM' : 'P.M.'}</span>
                {span.end > span.start && <span className={styles.pmDashLine} />}
              </div>
            ))}
          </div>
        )}
        {letRingSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGrid} aria-hidden="true">
            {letRingSpans.map((span) => (
              <div
                key={`lr-${span.start}-${span.end}`}
                className={`${styles.letRingRail} mono-tabular`}
                style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
              >
                <span>let ring</span>
                {span.end > span.start && <span className={styles.pmDashLine} />}
              </div>
            ))}
          </div>
        )}
        {hasLyrics && (
          <div className={styles.lyricGrid} style={colGrid}>
            {bar.columns.map((col) => (
              <span key={`lyr-${col.id}`} className={styles.lyricSyllable}>
                {col.lyric ?? ''}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}, (prev, next) => {
  const keys = Object.keys(next) as (keyof TabBuilderMeasureProps)[];
  if (Object.keys(prev).length !== keys.length) return false;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (key === 'staff') {
      if (!areStaffLayoutsEqual(prev.staff, next.staff)) return false;
    } else if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
});
