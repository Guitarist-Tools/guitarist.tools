import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { TabBar } from '../../domain/tabModel';
import { useI18n } from '../../i18n/useI18n';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  buildDiEnvelopeFromAudioBuffer,
  type CapturedDiEnvelope,
} from '../../tracks/diEnvelopeRecorder';
import {
  analyzeRecordedTake,
  clampTakeDelayOffsetMs,
  findOptimalDelayOffsetMs,
  MAX_TAKE_DELAY_OFFSET_MS,
  MIN_TAKE_DELAY_OFFSET_MS,
  type TakeBarIssueKind,
  type TakeCoachingHint,
} from '../../tracks/takeTimingAnalysis';
import { Badge, Button, ModalDialog } from '../ui/Primitives';
import { drawTakeAnalysisCanvas, readTakeAnalysisPalette } from './takeAnalysisCanvas';
import styles from './TakeAnalysisPanel.module.css';

interface TakeAnalysisPanelProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly songTitle: string;
  readonly capturedEnvelope: CapturedDiEnvelope | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly tabBars?: readonly TabBar[] | null;
  readonly onLoopRange: (startSec: number, endSec: number, startBar: number, endBar: number) => void;
}

/** Wall-clock ms shifted per horizontal drag pixel (drag left -> move DI earlier / +ms). */
const DRAG_MS_PER_PX = 2;

function issueIcon(issue: TakeBarIssueKind): string {
  switch (issue) {
    case 'rushing':
      return 'arrow_back';
    case 'dragging':
      return 'arrow_forward';
    case 'weak-attack':
      return 'volume_down';
    case 'mute-bleed':
      return 'do_not_disturb_on';
  }
}

function issueBadgeTone(issue: TakeBarIssueKind): 'info' | 'warning' | 'danger' {
  if (issue === 'rushing') return 'info';
  if (issue === 'mute-bleed') return 'danger';
  return 'warning';
}

/** Modal analyzer overlaying a recorded DI waveform onto the song beat grid and tab stops. */
export const TakeAnalysisPanel = memo(function TakeAnalysisPanel({
  open,
  onClose,
  songTitle,
  capturedEnvelope,
  effectiveBeats,
  tabBars,
  onLoopRange,
}: TakeAnalysisPanelProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startOffsetMs: number;
  } | null>(null);

  const [importedEnvelope, setImportedEnvelope] = useState<CapturedDiEnvelope | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [delayOffsetMs, setDelayOffsetMs] = useState<number>(() =>
    capturedEnvelope ? findOptimalDelayOffsetMs(capturedEnvelope, effectiveBeats) : 0,
  );
  const [windowBarStart, setWindowBarStart] = useState<number>(0);
  const [barsPerView, setBarsPerView] = useState<number>(8);
  const [isDraggingWave, setIsDraggingWave] = useState(false);
  const [trackedCapturedId, setTrackedCapturedId] = useState<string | null>(
    capturedEnvelope?.id ?? null,
  );

  if ((capturedEnvelope?.id ?? null) !== trackedCapturedId) {
    setTrackedCapturedId(capturedEnvelope?.id ?? null);
    setImportedEnvelope(null);
    setImportError(null);
    setWindowBarStart(0);
    setDelayOffsetMs(
      capturedEnvelope ? findOptimalDelayOffsetMs(capturedEnvelope, effectiveBeats) : 0,
    );
  }

  const activeEnvelope = importedEnvelope ?? capturedEnvelope;

  const analysis = useMemo(() => {
    if (!activeEnvelope) return null;
    return analyzeRecordedTake(activeEnvelope, effectiveBeats, {
      delayOffsetMs,
      tabBars,
    });
  }, [activeEnvelope, delayOffsetMs, effectiveBeats, tabBars]);

  const maxBarStart = Math.max(0, (analysis?.bars.length ?? 0) - barsPerView);
  const safeBarStart = Math.min(windowBarStart, maxBarStart);
  const panStep = Math.max(2, Math.floor(barsPerView / 2));

  const viewBounds = useMemo(() => {
    if (!activeEnvelope) return { start: 0, end: 8 };
    const bars = analysis?.bars ?? [];
    if (bars.length === 0) {
      return {
        start: activeEnvelope.songStartSec,
        end: Math.max(activeEnvelope.songStartSec + 4, activeEnvelope.songEndSec),
      };
    }
    const first = bars[safeBarStart] ?? bars[0]!;
    const last = bars[Math.min(bars.length - 1, safeBarStart + barsPerView - 1)] ?? first;
    return { start: first.startSec, end: last.endSec };
  }, [activeEnvelope, analysis?.bars, barsPerView, safeBarStart]);

  useEffect(() => {
    if (!open || !activeEnvelope || !analysis) return;
    const wrap = canvasWrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const syncViewportDensity = () => {
      const width = wrap.getBoundingClientRect().width;
      if (width > 0) {
        const nextBars = width < 480 ? 4 : 8;
        setBarsPerView((prev) => (prev === nextBars ? prev : nextBars));
      }
    };
    const render = () => {
      syncViewportDensity();
      drawTakeAnalysisCanvas(
        canvas,
        readTakeAnalysisPalette(wrap),
        activeEnvelope,
        effectiveBeats,
        analysis,
        viewBounds.start,
        viewBounds.end,
      );
    };
    render();
    const ro = new ResizeObserver(render);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [activeEnvelope, analysis, effectiveBeats, open, viewBounds.end, viewBounds.start]);

  const handleAutoAlign = useCallback(() => {
    if (!activeEnvelope) return;
    setDelayOffsetMs(findOptimalDelayOffsetMs(activeEnvelope, effectiveBeats));
  }, [activeEnvelope, effectiveBeats]);

  const handleWavePointerDown = useCallback(
    (e: PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startOffsetMs: delayOffsetMs,
      };
      setIsDraggingWave(true);
    },
    [delayOffsetMs],
  );

  const handleWavePointerMove = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    // Dragging left (dx < 0) pulls DI earlier (+ms delay compensation); dragging right pushes DI later.
    const nextOffset = clampTakeDelayOffsetMs(drag.startOffsetMs - dx * DRAG_MS_PER_PX);
    setDelayOffsetMs(nextOffset);
  }, []);

  const handleWavePointerEnd = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDraggingWave(false);
  }, []);

  const handleWaveKeyDown = useCallback((e: KeyboardEvent<HTMLCanvasElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setDelayOffsetMs((prev) => clampTakeDelayOffsetMs(prev + step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setDelayOffsetMs((prev) => clampTakeDelayOffsetMs(prev - step));
    } else if (e.key === '0' || e.key === 'Home') {
      e.preventDefault();
      setDelayOffsetMs(0);
    }
  }, []);

  const handleWavFileSelected = useCallback(
    async (file: File | null) => {
      if (!file) return;
      setImportError(null);
      try {
        const arrayBuffer = await file.arrayBuffer();
        const ctx = new AudioContext();
        try {
          const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
          const env = buildDiEnvelopeFromAudioBuffer(decoded, {
            label: file.name,
            songStartSec: 0,
            playbackRate: 1.0,
          });
          if (!env) {
            setImportError(t('takeAnalysis.importFailed'));
            return;
          }
          setImportedEnvelope(env);
          setWindowBarStart(0);
          setDelayOffsetMs(findOptimalDelayOffsetMs(env, effectiveBeats));
        } finally {
          await ctx.close().catch(() => {});
        }
      } catch {
        setImportError(t('takeAnalysis.importFailed'));
      }
    },
    [effectiveBeats, t],
  );

  const formatHintSummary = (hint: TakeCoachingHint): string => {
    const barLabel =
      hint.startBar === hint.endBar
        ? t('takeAnalysis.singleBar', { bar: hint.startBar })
        : t('takeAnalysis.barRange', { start: hint.startBar, end: hint.endBar });
    if (hint.primaryIssue === 'rushing' && hint.avgOffsetMs !== null) {
      return t('takeAnalysis.hintRushing', {
        bars: barLabel,
        ms: `${-Math.abs(hint.avgOffsetMs)}`,
      });
    }
    if (hint.primaryIssue === 'dragging' && hint.avgOffsetMs !== null) {
      return t('takeAnalysis.hintDragging', {
        bars: barLabel,
        ms: `+${Math.abs(hint.avgOffsetMs)}`,
      });
    }
    if (hint.primaryIssue === 'mute-bleed') {
      return t('takeAnalysis.hintMuteBleed', { bars: barLabel, pct: hint.muteBleedPct });
    }
    return t('takeAnalysis.hintWeakAttack', { bars: barLabel, count: hint.weakStrokeCount });
  };

  const delayText = `${delayOffsetMs > 0 ? '+' : ''}${delayOffsetMs} ms`;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      size="xl"
      title={t('takeAnalysis.modalTitle', { song: songTitle })}
    >
      <div className={styles.root}>
        <p className={styles.metaText}>
          {activeEnvelope
            ? t('takeAnalysis.takeMeta', {
                label: activeEnvelope.label,
                sec: Math.round(activeEnvelope.durationSec),
              })
            : t('takeAnalysis.emptySubtitle')}
        </p>

        <div className={styles.topToolbar}>
          <div className={styles.summaryBadges}>
            {analysis && (
              <>
                <Badge
                  tone={analysis.lockedPct >= 80 ? 'success' : 'warning'}
                  className={`${styles.badgeLocked} mono-tabular`}
                >
                  {t('takeAnalysis.lockedPct', { pct: analysis.lockedPct })}
                </Badge>
                <Badge tone="neutral" className={`${styles.badgeOffset} mono-tabular`}>
                  {t('takeAnalysis.avgOffset', {
                    ms:
                      analysis.overallAvgOffsetMs !== null
                        ? `${analysis.overallAvgOffsetMs > 0 ? '+' : ''}${analysis.overallAvgOffsetMs}`
                        : '--',
                  })}
                </Badge>
                <Badge
                  tone={analysis.flaggedBarCount > 0 ? 'warning' : 'success'}
                  className={`${styles.badgeFlagged} mono-tabular`}
                >
                  {t('takeAnalysis.flaggedBars', { count: analysis.flaggedBarCount })}
                </Badge>
              </>
            )}
          </div>
          <div className={styles.fileActions}>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className={styles.hiddenFileInput}
              onChange={(e) => {
                void handleWavFileSelected(e.target.files?.[0] ?? null);
                e.currentTarget.value = '';
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              icon="upload_file"
              onClick={() => fileInputRef.current?.click()}
            >
              {t('takeAnalysis.loadWav')}
            </Button>
            {importedEnvelope && capturedEnvelope && (
              <Button variant="ghost" size="sm" onClick={() => setImportedEnvelope(null)}>
                {t('takeAnalysis.useRecordedTake')}
              </Button>
            )}
          </div>
        </div>

        {importError && (
          <div role="alert" className={styles.errorBanner}>
            {importError}
          </div>
        )}

        {!activeEnvelope || !analysis ? (
          <div className={styles.emptyState}>
            <span className="material-symbols-outlined" aria-hidden="true">
              graphic_eq
            </span>
            <p>{t('takeAnalysis.emptyBody')}</p>
            <Button
              variant="primary"
              size="sm"
              icon="upload_file"
              onClick={() => fileInputRef.current?.click()}
            >
              {t('takeAnalysis.loadWav')}
            </Button>
          </div>
        ) : (
          <>
            <div className={styles.canvasSection}>
              <div className={styles.waveToolbar}>
                <div className={styles.alignGroup}>
                  <Button variant="secondary" size="sm" icon="auto_fix_high" onClick={handleAutoAlign}>
                    {t('takeAnalysis.autoAlign')}
                  </Button>
                  <span className={`${styles.offsetPill} mono-tabular`} aria-live="polite">
                    {delayText}
                  </span>
                </div>

                {maxBarStart > 0 && (
                  <div className={styles.panControls}>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="chevron_left"
                      disabled={safeBarStart <= 0}
                      aria-label={t('takeAnalysis.prevBars')}
                      onClick={() => setWindowBarStart((prev) => Math.max(0, prev - panStep))}
                    />
                    <span className="mono-tabular">
                      B{(analysis.bars[safeBarStart]?.barNumber ?? 1)}-B
                      {(analysis.bars[Math.min(analysis.bars.length - 1, safeBarStart + barsPerView - 1)]
                        ?.barNumber ?? 1)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="chevron_right"
                      disabled={safeBarStart >= maxBarStart}
                      aria-label={t('takeAnalysis.nextBars')}
                      onClick={() => setWindowBarStart((prev) => Math.min(maxBarStart, prev + panStep))}
                    />
                  </div>
                )}
              </div>

              <div
                ref={canvasWrapRef}
                className={`${styles.canvasWrap} ${isDraggingWave ? styles.canvasWrapDragging : ''}`}
              >
                <canvas
                  ref={canvasRef}
                  tabIndex={0}
                  role="slider"
                  aria-label={t('takeAnalysis.canvasAria')}
                  aria-valuemin={MIN_TAKE_DELAY_OFFSET_MS}
                  aria-valuemax={MAX_TAKE_DELAY_OFFSET_MS}
                  aria-valuenow={delayOffsetMs}
                  aria-valuetext={t('takeAnalysis.delayAriaValue', { ms: delayText })}
                  className={styles.canvas}
                  onPointerDown={handleWavePointerDown}
                  onPointerMove={handleWavePointerMove}
                  onPointerUp={handleWavePointerEnd}
                  onPointerCancel={handleWavePointerEnd}
                  onKeyDown={handleWaveKeyDown}
                />
              </div>

              <div className={styles.canvasFooter}>
                <span className={styles.dragHint}>{t('takeAnalysis.dragToAlign')}</span>
                <div className={styles.legendStrip}>
                  <span>● {t('takeAnalysis.legendLocked')}</span>
                  <span>← {t('takeAnalysis.legendEarly')}</span>
                  <span>→ {t('takeAnalysis.legendLate')}</span>
                  <span>◌ {t('takeAnalysis.legendWeak')}</span>
                  <span>▧ {t('takeAnalysis.legendStops')}</span>
                </div>
              </div>
            </div>

            <div className={styles.hintsSection}>
              <h3 className={styles.hintsHeading}>{t('takeAnalysis.hintsTitle')}</h3>
              <div className={styles.hintsViewport}>
                {analysis.hints.length === 0 ? (
                  <p className={styles.allCleanMsg} role="status">
                    {t('takeAnalysis.allClean')}
                  </p>
                ) : (
                  <ul className={styles.hintsList} role="list">
                    {analysis.hints.map((hint) => (
                      <li key={hint.id} className={styles.hintRow}>
                        <div className={styles.hintInfo}>
                          <Badge tone={issueBadgeTone(hint.primaryIssue)}>
                            <span className="material-symbols-outlined" aria-hidden="true">
                              {issueIcon(hint.primaryIssue)}
                            </span>
                            {t(`takeAnalysis.issue.${hint.primaryIssue}`)}
                          </Badge>
                          <span className={styles.hintText}>{formatHintSummary(hint)}</span>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="repeat"
                          className={styles.hintLoopBtn}
                          onClick={() => {
                            onLoopRange(hint.startSec, hint.endSec, hint.startBar, hint.endBar);
                            onClose();
                          }}
                        >
                          {t('takeAnalysis.loopBars', {
                            bars:
                              hint.startBar === hint.endBar
                                ? `${hint.startBar}`
                                : `${hint.startBar}-${hint.endBar}`,
                          })}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
});
