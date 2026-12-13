import { memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import type { NoteMatchStatus } from '../../domain/tabMatcher';
import {
  computeBarColumnGeometry,
  computeBarColumnWeights,
  resolveColumnIndexFromRatio,
} from '../../domain/tabSheetLayout';
import type { TabCursor } from '../../domain/tabBuilder';
import { formatNoteFretGlyph } from '../../domain/tabArticulationGeometry';
import { TabArticulationOverlay } from '../tabs/TabArticulationOverlay';
import { TabRhythmSvg } from '../tabs/TabRhythmSvg';
import { handleTabContextMenu } from './tabContextMenu';
import styles from './TabBuilder.module.css';

const EDITOR_STAFF_ROW_HEIGHT_PX = 13.44; // matches --ed-row: 0.84rem
const EDITOR_STAFF_PADDING_X_PX = 2; // matches padding-inline: 0.12rem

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
      placeholder="Section label…"
      aria-label={`Bar ${barNumber} label`}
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
      aria-label={`Bar ${barNumber} tempo BPM`}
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

export interface TabBuilderMeasureProps {
  canvasId: string;
  bar: TabBar;
  nextBarFirstCol: TabColumn | undefined;
  baseBpm: number;
  stringLabels: readonly string[];
  stringCount: number;
  barWidthPx: number;
  studyRowHeight?: number;
  hasArticulations: boolean;
  isLastBar: boolean;
  isSelectedBar: boolean;
  timeSigChanged: boolean;
  cursorStep: number;
  cursorString: number;
  playStep?: number;
  selectionStartStep: number;
  selectionEndStep: number;
  isInvalidBar: boolean;
  validationBadge: string | undefined;
  validationMessage: string | undefined;
  isEditingLabel: boolean;
  isEditingTempo: boolean;
  matchMap: Readonly<Record<string, NoteMatchStatus>> | undefined;
  onCellPointerDown: (e: ReactPointerEvent<HTMLButtonElement>, cell: TabCursor) => void;
  onCellClick: (e: ReactMouseEvent<HTMLButtonElement>, cell: TabCursor) => void;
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
  nextBarFirstCol,
  baseBpm,
  stringLabels,
  stringCount,
  barWidthPx,
  studyRowHeight,
  hasArticulations,
  isLastBar,
  isSelectedBar,
  timeSigChanged,
  cursorStep,
  cursorString,
  playStep = -1,
  selectionStartStep,
  selectionEndStep,
  isInvalidBar,
  validationBadge,
  validationMessage,
  isEditingLabel,
  isEditingTempo,
  matchMap,
  onCellPointerDown,
  onCellClick,
  onSeekPlayCursor,
  onEditBarLabel,
  onCommitBarLabel,
  onCancelBarLabel,
  onEditBarTempo,
  onCommitBarTempo,
  onCancelBarTempo,
  onBarContextMenu,
  onInspectBarValidation,
}: TabBuilderMeasureProps) {
  const colGrid = useMemo(
    () => ({
      gridTemplateColumns: computeBarColumnWeights(bar.columns)
        .map((w) => `${Number(w.toFixed(2))}fr`)
        .join(' '),
    }),
    [bar.columns],
  );
  const colEdges = useMemo(
    () => computeBarColumnGeometry(bar.columns, Math.max(1, barWidthPx - EDITOR_STAFF_PADDING_X_PX * 2)).normalizedEdges,
    [bar.columns, barWidthPx],
  );
  const beatSteps = Math.max(1, Math.round(bar.stepsPerBar / (bar.beats ?? 4)));

  const handleScrubPlayCursor = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const innerWidth = Math.max(1, rect.width - EDITOR_STAFF_PADDING_X_PX * 2);
    const ratio = Math.max(
      0,
      Math.min(0.9999, (e.clientX - rect.left - EDITOR_STAFF_PADDING_X_PX) / innerWidth),
    );
    const stepInBar =
      colEdges.length > 0
        ? resolveColumnIndexFromRatio(colEdges, ratio)
        : Math.floor(ratio * Math.max(1, bar.stepsPerBar));
    onSeekPlayCursor({ bar: bar.index, step: stepInBar });
  };

  const { pmSpans, letRingSpans } = useMemo(() => {
    const pm: Array<{ start: number; end: number }> = [];
    const lr: Array<{ start: number; end: number }> = [];
    bar.columns.forEach((col, idx) => {
      const isPm = col.isPalmMuted || col.notes.some((n) => n.technique === 'pm');
      if (isPm) {
        const last = pm[pm.length - 1];
        if (last && idx === last.end + 1) last.end = idx;
        else pm.push({ start: idx, end: idx });
      }
      const isLetRing = col.notes.some((n) => n.letRing);
      if (isLetRing) {
        const last = lr[lr.length - 1];
        if (last && idx === last.end + 1) last.end = idx;
        else lr.push({ start: idx, end: idx });
      }
    });
    return { pmSpans: pm, letRingSpans: lr };
  }, [bar.columns]);

  const barNum = bar.barNumber ?? bar.index + 1;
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

  return (
    <div
      className={[
        styles.measure,
        isLastBar ? styles.measureFinal : '',
        bar.doubleBarline ? styles.measureDoubleBarline : '',
        isSelectedBar ? styles.measureSelected : '',
        isInvalidBar ? styles.measureInvalid : '',
        bar.repeatStart ? styles.measureRepeatStart : '',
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
        title="Click above or below the tab to move the playback cursor"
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
            title={`Edit Bar ${barNum} label`}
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
            title={`Add custom label to Bar ${barNum}`}
          >
            + label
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
            title={`Tempo change: ♩=${bar.bpm} BPM (click to edit)`}
          >
            ♩={bar.bpm}
          </button>
        ) : null}

        {timeSigChanged && (
          <span className={`${styles.measureTimeBadge} mono-tabular`}>
            {bar.beats ?? 4}/{bar.beatType ?? 4}
          </span>
        )}

        {bar.keySignature && (
          <span className={styles.measureGpBadge} title={`Key of ${bar.keySignature}`}>
            Key:{bar.keySignature}
          </span>
        )}

        {bar.anacrusis && (
          <span className={styles.measureGpBadge} title="Pickup / Anacrusis measure">
            Pickup
          </span>
        )}

        {bar.freeTime && (
          <span className={styles.measureGpBadge} title="Free time measure">
            Free
          </span>
        )}

        {bar.tripletFeel && bar.tripletFeel !== 'none' && (
          <span className={styles.measureGpBadge} title={`Swing / triplet feel (${bar.tripletFeel})`}>
            Swing {bar.tripletFeel}
          </span>
        )}

        {bar.tempoRamp && (
          <span className={`${styles.measureGpBadge} ${styles.measureItalicBadge}`} title={bar.tempoRamp === 'rit' ? 'Ritardando (slow down)' : 'Accelerando (speed up)'}>
            {bar.tempoRamp}.
          </span>
        )}

        {bar.fermata && (
          <span className={styles.measureGpBadge} title="Fermata (hold)">
            𝄐
          </span>
        )}

        {roadmapLabel && (
          <span className={styles.measureRoadmapBadge} title={`Navigation marker: ${roadmapLabel}`}>
            {roadmapLabel}
          </span>
        )}

        {bar.volta && (
          <span className={`${styles.measureVoltaBracket} mono-tabular`} title={`Alternate ending ${bar.volta}`}>
            {bar.volta}.
          </span>
        )}

        {bar.repeatEnd && (
          <span className={`${styles.measureRepeatBadge} mono-tabular`} title={`Repeat section ${bar.repeatEnd}×`}>
            {bar.repeatEnd}×
          </span>
        )}

        {isInvalidBar && (validationBadge || validationMessage) && (
          <button
            type="button"
            className={styles.measureErrorIcon}
            aria-label={validationMessage ?? 'Measure exceeds beat capacity'}
            data-tooltip={validationMessage ?? 'Measure exceeds beat capacity'}
            title={validationMessage ?? 'Measure exceeds beat capacity'}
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

      {hasArticulations && (
        <div
          className={`${styles.measureArtBand} ${styles.playScrubZone}`}
          onClick={handleScrubPlayCursor}
          title="Click above or below the tab to move the playback cursor"
        >
          {studyRowHeight && <div className={styles.pickGrid} style={colGrid} aria-hidden="true">
            {bar.columns.map(column => <span key={column.id}>
              {column.pickStroke === 'down' ? '⊓' : column.pickStroke === 'up' ? 'V' : ''}
            </span>)}
          </div>}
        </div>
      )}

      <div
        className={styles.measureStaff}
        data-bar-staff="true"
        data-bar-idx={bar.index}
        data-steps={bar.stepsPerBar}
      >
        <TabArticulationOverlay
          bar={bar}
          nextBarFirstCol={nextBarFirstCol}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={EDITOR_STAFF_PADDING_X_PX}
          rowHeightPx={studyRowHeight ?? EDITOR_STAFF_ROW_HEIGHT_PX}
          zoom={studyRowHeight ? 1.3 : 1}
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
                  isInRange ? styles.colSelected : '',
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

        {stringLabels.map((strLabel, sIdx) => (
          <div key={`${sIdx}-${strLabel}`} className={styles.stringRow}>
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
                    aria-label={`Bar ${barNum}, step ${col.stepInBar + 1}, string ${strLabel}${note ? `, fret ${note.fret}` : col.restDurationSteps ? ', rest' : ', empty'}`}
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
      </div>

      <div
        className={`${styles.measureFooter} ${styles.playScrubZone}`}
        onClick={handleScrubPlayCursor}
        title="Click above or below the tab to move the playback cursor"
      >
        <TabRhythmSvg
          columns={bar.columns}
          stepsPerBar={bar.stepsPerBar}
          beats={bar.beats}
          beatType={bar.beatType}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={EDITOR_STAFF_PADDING_X_PX}
          zoom={studyRowHeight ? 1.2 : 1}
          showPickStrokes={!studyRowHeight}
          className={styles.rhythmSvg}
        />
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
});
