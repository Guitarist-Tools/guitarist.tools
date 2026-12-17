import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { LegatoStep } from '../../domain/legato';
import { useGlobalTabZoom } from '../../hooks/useGlobalTabZoom';
import { useI18n } from '../../i18n/useI18n';
import { useSavedTunings } from '../../state/practiceContext';
import { TabZoomControl } from '../tabs/TabZoomControl';
import styles from './LegatoDrill.module.css';

interface LegatoTabSheetProps {
  steps: readonly LegatoStep[];
  cursor: number;
  repickedIndices: ReadonlySet<number>;
  tuning?: GuitarTuningConfig;
  onPreviewStep?: (step: LegatoStep) => void;
}

interface TabSystemChunk {
  readonly startIndex: number;
  readonly steps: readonly LegatoStep[];
}

/** Splits long legato patterns (e.g. 18-note 6-string 3NPS) into balanced 9-note TAB systems. */
function splitIntoSystems(steps: readonly LegatoStep[]): TabSystemChunk[] {
  if (steps.length <= 10) {
    return [{ startIndex: 0, steps }];
  }
  const perSystem = Math.ceil(steps.length / 2);
  const chunks: TabSystemChunk[] = [];
  for (let i = 0; i < steps.length; i += perSystem) {
    chunks.push({ startIndex: i, steps: steps.slice(i, i + perSystem) });
  }
  return chunks;
}

/**
 * Renders curved guitar-tab slur arcs (`H` / `P`) connecting consecutive legato notes on the same
 * string, plus classic down-pick markers (`⊓`) above picked anchor notes.
 */
function LegatoArticulationOverlay({
  steps,
  startIndex,
  cursor,
  repickedIndices,
}: {
  steps: readonly LegatoStep[];
  startIndex: number;
  cursor: number;
  repickedIndices: ReadonlySet<number>;
}) {
  const n = Math.max(1, steps.length);
  const colW = 100;
  const viewW = n * colW;
  const viewH = 34;

  return (
    <div className={styles.slurOverlayWrap} aria-hidden="true">
      <svg
        className={styles.slurOverlaySvg}
        viewBox={`0 0 ${viewW} ${viewH}`}
        preserveAspectRatio="none"
      >
        {steps.map((step, localIdx) => {
          const globalIdx = startIndex + localIdx;
          const cx = localIdx * colW + colW / 2;

          if (step.articulation === 'pick') {
            return null;
          }

          const prev = steps[localIdx - 1];
          if (!prev || prev.stringIndex !== step.stringIndex) return null;

          const prevCx = (localIdx - 1) * colW + colW / 2;
          const x1 = prevCx + 14;
          const x2 = cx - 14;
          const midX = (x1 + x2) / 2;
          const isCurrent = globalIdx === cursor;
          const isDone = globalIdx < cursor;
          const isRepicked = repickedIndices.has(globalIdx);

          const arcClass = isRepicked
            ? styles.slurArcRepicked
            : isCurrent
              ? styles.slurArcActive
              : isDone
                ? styles.slurArcDone
                : styles.slurArc;

          return (
            <path
              key={`slur-${globalIdx}`}
              className={arcClass}
              d={`M ${x1} 31 Q ${midX} 13 ${x2} 31`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>

      {/* Proportional unstretched H / P and ⊓ pick glyphs */}
      {steps.map((step, localIdx) => {
        const globalIdx = startIndex + localIdx;
        const isCurrent = globalIdx === cursor;
        const isDone = globalIdx < cursor;
        const isRepicked = repickedIndices.has(globalIdx);

        if (step.articulation === 'pick') {
          const leftPct = ((localIdx + 0.5) / n) * 100;
          return (
            <span
              key={`pick-lbl-${globalIdx}`}
              className={`${styles.pickMarkGlyph} ${isCurrent ? styles.pickSymbolActive : ''} mono-tabular`}
              style={{ insetInlineStart: `${leftPct}%` }}
            >
              ⊓
            </span>
          );
        }

        const prev = steps[localIdx - 1];
        if (!prev || prev.stringIndex !== step.stringIndex) return null;
        const midPct = ((localIdx) / n) * 100;
        const cls = isRepicked
          ? styles.slurLabelRepicked
          : isCurrent
            ? styles.slurLabelActive
            : isDone
              ? styles.slurLabelDone
              : styles.slurLabelHtml;

        return (
          <span
            key={`hp-lbl-${globalIdx}`}
            className={`${cls} mono-tabular`}
            style={{ insetInlineStart: `${midPct}%` }}
          >
            {step.articulation === 'h' ? 'H' : 'P'}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Engraved 6-line Guitar TAB view for Legato Practice: renders continuous `e B G D A E` string
 * lines, `TAB` clef, fret numerals seated on each string, curved `H`/`P` slur arcs, down-pick
 * anchors, fretting-finger guides, and live low-latency AM4 hit/re-pick highlights.
 */
export const LegatoTabSheet = memo(function LegatoTabSheet({
  steps,
  cursor,
  repickedIndices,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  onPreviewStep,
}: LegatoTabSheetProps) {
  const { t } = useI18n();
  const savedTunings = useSavedTunings();
  const { zoom } = useGlobalTabZoom();
  const systems = splitIntoSystems(steps);
  const stringLabels = getTuningStringLabels(tuning);
  const currentMeasure = useRef<HTMLDivElement>(null);
  const currentNote = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const sheet = currentMeasure.current;
    const note = currentNote.current;
    if (!note || !sheet || sheet.scrollWidth <= sheet.clientWidth) return;
    // Keep the active note in view without scrolling the surrounding exercise.
    const bounds = sheet.getBoundingClientRect();
    const target = note.getBoundingClientRect();
    if (target.left < bounds.left || target.right > bounds.right) {
      sheet.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
    }
  }, [cursor, steps]);

  return (
    <div
      className={styles.tabCard}
      style={{ '--string-count': tuning.stringCount, '--tab-zoom': zoom } as CSSProperties}
    >
      <div className={styles.tabSheetHeader}>
        <span className={styles.tabSheetTuning}>{formatTuningSummary(tuning, savedTunings)}</span>
        <TabZoomControl compact />
      </div>
      <div
        className={styles.tabSheetWrap}
        role="region"
        aria-label={t('legato.tabAria', { count: tuning.stringCount })}
      >
      {systems.map((sys, sysIdx) => {
        const colCount = sys.steps.length;
        const gridCols = { gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` };

        return (
          <div key={sys.startIndex} className={styles.tabSystem}>
            {/* Left TAB Clef & String Tuning Labels */}
            <div className={styles.tabClefCol} aria-hidden="true">
              <div className={styles.clefTopSpacer} />
              <div className={styles.clefStaff}>
                <div className={styles.clefLinesBackdrop}>
                  {stringLabels.map((label, sIdx) => (
                    <div key={`${sIdx}-${label}`} className={styles.clefLine} />
                  ))}
                </div>
                <div className={styles.clefInner}>
                  {sysIdx === 0 && (
                    <div className={`${styles.tabWordClef} mono-tabular`}>
                      <span>T</span>
                      <span>A</span>
                      <span>B</span>
                    </div>
                  )}
                  <div className={styles.clefStringStack}>
                    {stringLabels.map((label, sIdx) => (
                      <span key={`${sIdx}-${label}`} className={`${styles.clefStringLabel} mono-tabular`}>
                        {label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className={`${styles.clefFingerLabel} mono-tabular`}>{t('legato.fingerShort')}</div>
            </div>

            {/* Right Engraved 6-Line Measure Area */}
            <div
              ref={cursor >= sys.startIndex && cursor < sys.startIndex + colCount ? currentMeasure : undefined}
              className={styles.tabMeasureArea}
              style={{ '--legato-columns': colCount } as CSSProperties}
            >
              {/* Curved Slur Arcs (H / P) + Pick Anchors (⊓) above the staff */}
              <div className={styles.slurHeaderRow}>
                <LegatoArticulationOverlay
                  steps={sys.steps}
                  startIndex={sys.startIndex}
                  cursor={cursor}
                  repickedIndices={repickedIndices}
                />
              </div>

              {/* 6-String Continuous Staff */}
              <div className={styles.tabStaff}>
                {/* Background column playhead & completion lanes */}
                <div className={styles.colOverlayGrid} style={gridCols} aria-hidden="true">
                  {sys.steps.map((step, localIdx) => {
                    const globalIdx = sys.startIndex + localIdx;
                    const isCurrent = globalIdx === cursor;
                    const isDone = globalIdx < cursor;
                    const isRepicked = repickedIndices.has(globalIdx);
                    const isGroupStart =
                      localIdx > 0 &&
                      step.articulation === 'pick' &&
                      sys.steps[localIdx - 1]?.stringIndex !== step.stringIndex;

                    return (
                      <div
                        key={step.index}
                        className={[
                          styles.tabColLane,
                          isGroupStart ? styles.tabGroupDivider : '',
                          isCurrent ? styles.tabColCurrent : '',
                          isDone && !isRepicked ? styles.tabColDone : '',
                          isRepicked ? styles.tabColRepicked : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      />
                    );
                  })}
                </div>

                {/* Horizontal String Lines with Seated Fret Numerals */}
                {stringLabels.map((stringLabel, sIdx) => (
                  <div key={`${sIdx}-${stringLabel}`} className={styles.stringLineRow}>
                    <div className={styles.stringCellsGrid} style={gridCols}>
                      {sys.steps.map((step, localIdx) => {
                        if (step.stringIndex !== sIdx) {
                          return <div key={step.index} className={styles.noteSlot} />;
                        }

                        const globalIdx = sys.startIndex + localIdx;
                        const isCurrent = globalIdx === cursor;
                        const isDone = globalIdx < cursor;
                        const isRepicked = repickedIndices.has(globalIdx);
                        const artText =
                          step.articulation === 'pick'
                            ? t('legato.artPick')
                            : step.articulation === 'h'
                              ? t('legato.artHammer')
                              : t('legato.artPull');

                        return (
                          <div key={step.index} className={styles.noteSlot}>
                            <button
                              ref={isCurrent ? currentNote : undefined}
                              type="button"
                              className={[
                                styles.tabFretBtn,
                                'mono-tabular',
                                isCurrent ? styles.tabFretCurrent : '',
                                isDone && !isRepicked ? styles.tabFretDone : '',
                                isRepicked ? styles.tabFretRepicked : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              onClick={() => onPreviewStep?.(step)}
                              aria-label={t('legato.noteAria', {
                                art: artText,
                                string: step.stringLabel,
                                fret: step.fret,
                                note: step.noteName,
                                finger: step.finger,
                              })}
                              title={
                                isRepicked
                                  ? t('legato.noteRepickedTitle', {
                                      string: step.stringLabel,
                                      fret: step.fret,
                                      note: step.noteName,
                                      art: artText.toLowerCase(),
                                    })
                                  : t('legato.noteTitle', {
                                      string: step.stringLabel,
                                      fret: step.fret,
                                      note: step.noteName,
                                      art: artText,
                                      finger: step.finger,
                                    })
                              }
                            >
                              {step.fret}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Fretting Finger Guide Row beneath the staff */}
              <div className={styles.fingerRow} style={gridCols} aria-hidden="true">
                {sys.steps.map((step, localIdx) => {
                  const globalIdx = sys.startIndex + localIdx;
                  const isCurrent = globalIdx === cursor;
                  return (
                    <span
                      key={step.index}
                      className={`${styles.fingerNum} ${isCurrent ? styles.fingerNumCurrent : ''} mono-tabular`}
                    >
                      {step.finger}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
      </div>

      <div className={styles.tabLegend} role="group" aria-label={t('legato.legendAria')}>
        <span>
          <strong className="mono-tabular">⊓</strong> {t('legato.legendPickOnce')}
        </span>
        <span>
          <strong className="mono-tabular">⌒ H</strong> {t('legato.artHammer')}
        </span>
        <span>
          <strong className="mono-tabular">⌒ P</strong> {t('legato.artPull')}
        </span>
        <span>
          <strong className="mono-tabular">{t('legato.fingerShort')}</strong> {t('legato.legendFinger')}
        </span>
      </div>
    </div>
  );
});
