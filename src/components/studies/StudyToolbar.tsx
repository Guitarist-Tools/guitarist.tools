import { memo, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SavedRigPreset } from '../../domain/pedalboard';
import { isPlayableTabPreset } from '../../domain/tabPlaybackRig';
import type { TabPlaybackRig } from '../../domain/tabPractice';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { MobileSpeedCard, MobileTransportBar } from '../tabs/MobilePlaybackPrimitives';
import mobilePrimitives from '../tabs/MobilePlaybackPrimitives.module.css';
import { Switch } from '../ui/Primitives';
import styles from './StudyToolbar.module.css';

const SPEED_PRESETS = [50, 75, 90, 100] as const;
const MIN_SPEED_PCT = 25;
const MAX_SPEED_PCT = 150;

interface MixControls {
  readonly click: boolean;
  readonly backing?: boolean;
  readonly onClickChange: (enabled: boolean) => void;
  readonly onBackingChange: (enabled: boolean) => void;
}

interface ReaderControls {
  readonly playbackRig: TabPlaybackRig;
  readonly savedRigs: readonly SavedRigPreset[];
  readonly onPlaybackRigChange: (choice: TabPlaybackRig) => void;
  readonly onSpeedCommit: () => void;
  readonly onGoToStart: () => void;
}

interface BpmLogControl {
  readonly bpm: number;
  readonly logged: boolean;
  readonly bestBpm: number | null;
  readonly onLog: () => void;
}

export interface StudyToolbarProps {
  readonly running: boolean;
  readonly canStop: boolean;
  readonly looping: boolean;
  readonly canToggleLoopLive: boolean;
  readonly countInBars: number;
  readonly isPlaying: boolean;
  readonly speed: number;
  readonly effectiveTempo: number;
  readonly canEditTempoLive: boolean;
  readonly metronomeExpanded: boolean;
  readonly isPortraitPhone?: boolean;
  readonly controlsOpen?: boolean;
  readonly controlsDrawerId?: string;
  readonly controlsBtnRef?: React.RefObject<HTMLButtonElement | null>;
  readonly onToggleControls?: () => void;
  readonly tempoInput: ReactNode;
  readonly metronomeButton: ReactNode;
  readonly bpmLog?: BpmLogControl;
  readonly mix?: MixControls;
  readonly readerControls?: ReaderControls;
  readonly showCreateExercise: boolean;
  readonly onPlayPause: () => void;
  readonly onStop: () => void;
  readonly onToggleLoop: () => void;
  readonly onToggleCountIn: () => void;
  readonly onSpeedChange: (speedPct: number, dragging?: boolean) => void;
  readonly onCreateExerciseClick?: (target: HTMLButtonElement) => void;
  readonly showChordTab?: boolean;
  readonly chordTabEnabled?: boolean;
  readonly onChordTabChange?: (checked: boolean) => void;
  readonly showHeatmap?: boolean;
  readonly heatmapEnabled?: boolean;
  readonly onHeatmapChange?: (checked: boolean) => void;
  readonly loopButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

function GoToStartButton({ onClick, compact = false }: { onClick: () => void; compact?: boolean }) {
  const { t } = useI18n();
  const label = t('tabs.goToStart');
  return (
    <button
      type="button"
      className={compact ? `${mobilePrimitives.tbBtn} ${mobilePrimitives.mobileIconBtn}` : `${styles.tbBtn} ${styles.startBtn}`}
      aria-label={label}
      title={label}
      onClick={event => {
        releasePointerFocus(event);
        onClick();
      }}
    >
      <span className="material-symbols-outlined" aria-hidden="true">first_page</span>
    </button>
  );
}

function PlaybackMix({ click, backing, onClickChange, onBackingChange, metronomeButton }: MixControls & { metronomeButton: ReactNode }) {
  const { t } = useI18n();
  const clickLabel = t('metronome.click');
  const backingLabel = t('study.backing');
  return (
    <div className={styles.mixRow}>
      <div className={styles.clickControl}>
        <Switch checked={click} onChange={onClickChange} ariaLabel={clickLabel}
          onLabel={clickLabel} offLabel={clickLabel} />
        {metronomeButton}
      </div>
      {backing !== undefined && (
        <Switch checked={backing} onChange={onBackingChange} ariaLabel={backingLabel}
          onLabel={backingLabel} offLabel={backingLabel} />
      )}
    </div>
  );
}

function ReaderRig({ playbackRig, savedRigs, onPlaybackRigChange, stacked = false }: ReaderControls & { stacked?: boolean }) {
  const { t } = useI18n();
  const presets = savedRigs.filter(isPlayableTabPreset);
  const missing = playbackRig.startsWith('preset:') && !presets.some(rig => playbackRig === `preset:${rig.id}`);
  return (
    <label className={stacked ? mobilePrimitives.readerRigField : styles.playbackRig}>
      {t('tabs.playbackRig')}
      <select value={playbackRig} onChange={event => onPlaybackRigChange(event.currentTarget.value as TabPlaybackRig)}>
        <option value="global">{t('tabs.followGlobal')}</option>
        <option value="clean">{t('tabs.cleanPlayback')}</option>
        {missing && <option disabled value={playbackRig}>{t('tabs.missingPlaybackRig')}</option>}
        {[false, true].map(factory => {
          const rigs = presets.filter(rig => Boolean(rig.isFactory) === factory);
          const group = factory ? 'rig.factoryPresets' : 'rig.userPresets';
          return rigs.length > 0 && (
            <optgroup key={group} label={t(group)}>
              {rigs.map(rig => <option key={rig.id} value={`preset:${rig.id}`}>{rig.name}</option>)}
            </optgroup>
          );
        })}
      </select>
    </label>
  );
}

function CountInToggleButton({
  countInBars,
  onToggleCountIn,
  compact = false,
  fullWidth = false,
}: {
  readonly countInBars: number;
  readonly onToggleCountIn: () => void;
  readonly compact?: boolean;
  readonly fullWidth?: boolean;
}) {
  const { t } = useI18n();
  const enabled = countInBars > 0;
  const barSummary = enabled
    ? t(countInBars === 1 ? 'songs.countInSingular' : 'songs.countInPlural', { bars: countInBars })
    : undefined;
  const label = countInBars > 1 ? `${t('songs.countIn')} · ${countInBars}` : t('songs.countIn');
  const title = barSummary ? `${t('songs.countIn')} (${barSummary})` : t('songs.countIn');
  return (
    <button
      type="button"
      className={
        fullWidth
          ? `${mobilePrimitives.tbBtn} ${mobilePrimitives.fullActionBtn}`
          : compact
            ? `${styles.tbBtn} ${styles.mobileIconBtn}`
            : styles.tbBtn
      }
      aria-pressed={enabled}
      aria-label={compact ? title : undefined}
      title={title}
      onClick={onToggleCountIn}
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        timer
      </span>
      {!compact && <span>{label}</span>}
    </button>
  );
}

export interface MobileStudyControlsPanelProps {
  readonly speed: number;
  readonly effectiveTempo: number;
  readonly isPlaying: boolean;
  readonly canEditTempoLive: boolean;
  readonly countInBars: number;
  readonly tempoInput: ReactNode;
  readonly metronomeButton: ReactNode;
  readonly metronomePanel?: ReactNode;
  readonly bpmLog?: BpmLogControl;
  readonly mix?: MixControls;
  readonly readerControls?: ReaderControls;
  readonly showCreateExercise: boolean;
  readonly onToggleCountIn: () => void;
  readonly onSpeedChange: (speedPct: number, dragging?: boolean) => void;
  readonly onCreateExerciseClick?: (target: HTMLButtonElement) => void;
  readonly showChordTab?: boolean;
  readonly chordTabEnabled?: boolean;
  readonly onChordTabChange?: (checked: boolean) => void;
  readonly showHeatmap?: boolean;
  readonly heatmapEnabled?: boolean;
  readonly onHeatmapChange?: (checked: boolean) => void;
  readonly chartViewControl?: ReactNode;
  readonly variationControls?: ReactNode;
}

/**
 * Portrait mobile controls panel for StudyPlayer (Exercises & Tab Reader), reusing the
 * Tabs screen's card-based layout (MobileSpeedCard, tempo strip, Metronome card).
 */
export const MobileStudyControlsPanel = memo(function MobileStudyControlsPanel({
  speed,
  effectiveTempo,
  isPlaying,
  canEditTempoLive,
  countInBars,
  tempoInput,
  metronomeButton,
  metronomePanel,
  bpmLog,
  mix,
  readerControls,
  showCreateExercise,
  onToggleCountIn,
  onSpeedChange,
  onCreateExerciseClick,
  showChordTab,
  chordTabEnabled,
  onChordTabChange,
  showHeatmap,
  heatmapEnabled,
  onHeatmapChange,
  chartViewControl,
  variationControls,
}: MobileStudyControlsPanelProps) {
  const { t } = useI18n();
  const speedDisabled = isPlaying && !canEditTempoLive;
  const handleResetSpeed = useCallback(() => onSpeedChange(100), [onSpeedChange]);
  const hasStudyOptions = Boolean(
    (showChordTab && onChordTabChange) ||
      (showHeatmap && onHeatmapChange) ||
      chartViewControl ||
      variationControls ||
      (!readerControls && showCreateExercise && onCreateExerciseClick),
  );

  const createExerciseBtn = showCreateExercise && onCreateExerciseClick && (
    <button
      type="button"
      className={`${mobilePrimitives.tbBtn} ${mobilePrimitives.fullActionBtn}`}
      aria-haspopup="dialog"
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onCreateExerciseClick(event.currentTarget);
      }}
    >
      <span className="material-symbols-outlined" aria-hidden="true">
        add
      </span>
      <span>{t('tabs.createExercise')}</span>
    </button>
  );

  return (
    <div className={mobilePrimitives.panelStack}>
      <MobileSpeedCard
        speedPct={speed}
        min={MIN_SPEED_PCT}
        max={MAX_SPEED_PCT}
        step={5}
        disabled={speedDisabled}
        sliderAriaValueText={`${t('songs.speedValueText', { pct: speed })} · ${Math.round(effectiveTempo)} BPM`}
        onChangeSpeedPct={onSpeedChange}
        onCommitSpeed={readerControls?.onSpeedCommit}
        onResetSpeed={handleResetSpeed}
      />

      {tempoInput}
      {bpmLog && (
        <button
          type="button"
          className={`${mobilePrimitives.tbBtn} ${mobilePrimitives.fullActionBtn}`}
          title={bpmLog.bestBpm ? `${t('metronome.logBpm', { bpm: bpmLog.bpm })} (${bpmLog.bestBpm})` : undefined}
          onClick={bpmLog.onLog}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {bpmLog.logged ? 'check' : 'bookmark_add'}
          </span>
          <span>{bpmLog.logged ? t('metronome.logged') : t('metronome.logBpm', { bpm: bpmLog.bpm })}</span>
        </button>
      )}
      <CountInToggleButton countInBars={countInBars} onToggleCountIn={onToggleCountIn} fullWidth />

      {(mix || metronomePanel) && (
        <div className={`${mobilePrimitives.subCard} ${mobilePrimitives.metronomeCard}`}>
          {mix && <PlaybackMix {...mix} metronomeButton={metronomeButton} />}
          {metronomePanel}
        </div>
      )}

      {readerControls && (
        <div className={mobilePrimitives.subCard}>
          <ReaderRig {...readerControls} stacked />
          {createExerciseBtn}
        </div>
      )}

      {hasStudyOptions && (
        <div className={mobilePrimitives.subCard}>
          {((showChordTab && onChordTabChange) || (showHeatmap && onHeatmapChange)) && (
            <div className={mobilePrimitives.toggleRow}>
              {showChordTab && onChordTabChange && (
                <label className={styles.tbToggleLabel}>
                  <input
                    type="checkbox"
                    checked={Boolean(chordTabEnabled)}
                    onChange={(e) => onChordTabChange(e.target.checked)}
                  />
                  <span>{t('study.chordTab')}</span>
                </label>
              )}
              {showHeatmap && onHeatmapChange && (
                <label className={styles.tbToggleLabel}>
                  <input
                    type="checkbox"
                    checked={Boolean(heatmapEnabled)}
                    disabled={isPlaying}
                    onChange={(e) => onHeatmapChange(e.target.checked)}
                  />
                  <span>{t('study.heatmap')}</span>
                </label>
              )}
            </div>
          )}
          {variationControls}
          {chartViewControl}
          {!readerControls && createExerciseBtn}
        </div>
      )}
    </div>
  );
});

/** Shared transport, mix and tempo controls for exercises and the tab reader. */
export const StudyToolbar = memo(function StudyToolbar(props: StudyToolbarProps) {
  const isPhone = useIsPhone();
  if (isPhone) {
    return <MobileStudyToolbar {...props} />;
  }
  return <DesktopStudyToolbar {...props} />;
});

function DesktopStudyToolbar({
  running,
  canStop,
  looping,
  canToggleLoopLive,
  countInBars,
  isPlaying,
  speed,
  canEditTempoLive,
  effectiveTempo,
  tempoInput,
  metronomeButton,
  bpmLog,
  mix,
  readerControls,
  showCreateExercise,
  onPlayPause,
  onStop,
  onToggleLoop,
  onToggleCountIn,
  onSpeedChange,
  onCreateExerciseClick,
  showChordTab,
  chordTabEnabled,
  onChordTabChange,
  showHeatmap,
  heatmapEnabled,
  onHeatmapChange,
  loopButtonRef,
}: StudyToolbarProps) {
  const { t } = useI18n();
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const speedSliderId = useId();
  const speedDisabled = isPlaying && !canEditTempoLive;
  const loopDisabled = isPlaying && !canToggleLoopLive;
  const isSpeedModified = speed !== 100;

  // Roving tabindex fallback only when browser lacks native `focusgroup` support.
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLElement>('button, input, select')).filter(
        (el) => !el.closest('[popover]') && !el.hasAttribute('disabled'),
      );

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
      const list = getItems();
      const idx = list.indexOf(target);
      if (idx < 0) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number;
      if (e.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + list.length) % list.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + list.length) % list.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = list.length - 1;
      else return;

      e.preventDefault();
      list[nextIdx]?.focus();
    };

    bar.addEventListener('keydown', onKeyDown);
    return () => bar.removeEventListener('keydown', onKeyDown);
  }, []);

  const actions = (
    <>
      {/* Group 2 — Tempo & Speed */}
      <div role="group" aria-label={t('tabStrip.tempoClusterAria')} className={styles.cluster}>
        {tempoInput}

        <div className={styles.speedGroup}>
          <label htmlFor={speedSliderId} className={styles.speedLabel}>
            {t('common.speed')}
          </label>
          <input
            id={speedSliderId}
            type="range"
            min={MIN_SPEED_PCT}
            max={MAX_SPEED_PCT}
            step={5}
            value={speed}
            disabled={speedDisabled}
            aria-valuetext={`${t('songs.speedValueText', { pct: speed })} · ${Math.round(effectiveTempo)} BPM`}
            title={`${Math.round(effectiveTempo)} BPM`}
            className={styles.speedRange}
            onChange={e => onSpeedChange(e.currentTarget.valueAsNumber, e.currentTarget.matches(':active'))}
            onPointerUp={readerControls?.onSpeedCommit}
          />
          <button
            type="button"
            className={`${styles.speedReadout} ${isSpeedModified ? styles.speedReadoutModified : ''} mono-tabular`}
            disabled={speedDisabled}
            aria-label={`${speed}% — ${t('songs.clickResetSpeedTitle')}`}
            title={t('songs.clickResetSpeedTitle')}
            onClick={() => onSpeedChange(100)}
          >
            {speed}%
          </button>
          <div className={styles.speedPresets} role="group" aria-label={t('transcription.speedPresets')}>
            {SPEED_PRESETS.map((pct) => (
              <button
                key={pct}
                type="button"
                className={styles.speedPill}
                aria-pressed={speed === pct}
                disabled={speedDisabled}
                onClick={() => onSpeedChange(pct)}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
        {bpmLog && (
          <button
            type="button"
            className={styles.tbBtn}
            title={bpmLog.bestBpm ? `${t('metronome.logBpm', { bpm: bpmLog.bpm })} (${bpmLog.bestBpm})` : undefined}
            onClick={bpmLog.onLog}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {bpmLog.logged ? 'check' : 'bookmark_add'}
            </span>
            <span>{bpmLog.logged ? t('metronome.logged') : t('metronome.logBpm', { bpm: bpmLog.bpm })}</span>
          </button>
        )}
      </div>

      {/* Group 3 — Contextual Actions */}
      {(showChordTab || showCreateExercise || showHeatmap) && (
        <div className={styles.cluster}>
          {showChordTab && onChordTabChange && (
            <label className={styles.tbToggleLabel}>
              <input
                type="checkbox"
                checked={Boolean(chordTabEnabled)}
                onChange={(e) => onChordTabChange(e.target.checked)}
              />
              <span>{t('study.chordTab')}</span>
            </label>
          )}
          {showHeatmap && onHeatmapChange && (
            <label className={styles.tbToggleLabel}>
              <input
                type="checkbox"
                checked={Boolean(heatmapEnabled)}
                disabled={isPlaying}
                onChange={(e) => onHeatmapChange(e.target.checked)}
              />
              <span>{t('study.heatmap')}</span>
            </label>
          )}
          {showCreateExercise && onCreateExerciseClick && (
            <button
              type="button"
              className={styles.tbBtn}
              aria-haspopup="dialog"
              onClick={(event) => {
                // WebKit does not focus a button on a pointer click. Restore focus here on close.
                event.currentTarget.focus({ preventScroll: true });
                onCreateExerciseClick(event.currentTarget);
              }}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add
              </span>
              <span>{t('tabs.createExercise')}</span>
            </button>
          )}
        </div>
      )}
    </>
  );

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={t('tabStrip.playerControlsAria')}
      className={styles.desktopToolbar}
      {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
    >
      {/* Group 1 — Transport */}
      <div role="group" aria-label={t('tabStrip.transportClusterAria')} className={styles.cluster}>
        <button
          type="button"
          className={`${styles.tbBtn} ${styles.tbBtnPrimary}`}
          onClick={onPlayPause}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {running ? 'pause' : 'play_arrow'}
          </span>
          <span>{t(running ? 'common.pause' : 'common.play')}</span>
        </button>

        <button
          type="button"
          className={styles.tbBtn}
          aria-disabled={!canStop}
          onClick={() => {
            if (canStop) onStop();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            stop
          </span>
          <span>{t('common.stop')}</span>
        </button>

        {readerControls && <GoToStartButton onClick={readerControls.onGoToStart} />}

        <button
          ref={loopButtonRef}
          type="button"
          className={styles.tbBtn}
          aria-pressed={looping}
          aria-disabled={loopDisabled || undefined}
          onClick={() => {
            if (!loopDisabled) onToggleLoop();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            repeat
          </span>
          <span>{t(looping ? 'songs.loopOn' : 'common.loop')}</span>
        </button>

        <CountInToggleButton countInBars={countInBars} onToggleCountIn={onToggleCountIn} />
      </div>

      {mix && <PlaybackMix {...mix} metronomeButton={metronomeButton} />}
      {readerControls && <ReaderRig {...readerControls} />}

      {readerControls ? <div className={styles.readerActions}>{actions}</div> : actions}
    </div>
  );
}

function MobileStudyToolbar({
  running,
  canStop,
  looping,
  canToggleLoopLive,
  countInBars,
  isPlaying,
  speed,
  effectiveTempo,
  canEditTempoLive,
  metronomeExpanded,
  isPortraitPhone = false,
  controlsOpen: controlledOpen,
  controlsDrawerId,
  controlsBtnRef: externalControlsBtnRef,
  onToggleControls,
  tempoInput,
  metronomeButton,
  mix,
  readerControls,
  showCreateExercise,
  onPlayPause,
  onStop,
  onToggleLoop,
  onToggleCountIn,
  onSpeedChange,
  onCreateExerciseClick,
  showChordTab,
  chordTabEnabled,
  onChordTabChange,
  showHeatmap,
  heatmapEnabled,
  onHeatmapChange,
  loopButtonRef,
}: StudyToolbarProps) {
  const { t } = useI18n();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const controlsOpen = isPortraitPhone && onToggleControls ? Boolean(controlledOpen) : uncontrolledOpen;
  const fallbackDrawerId = useId();
  const drawerId = isPortraitPhone && controlsDrawerId ? controlsDrawerId : fallbackDrawerId;
  const speedSliderId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const stickyHostRef = useRef<HTMLElement | null>(null);
  const internalControlsBtnRef = useRef<HTMLButtonElement | null>(null);
  const controlsBtnRef = externalControlsBtnRef ?? internalControlsBtnRef;

  useViewportClearanceMaxHeight({
    active: !isPortraitPhone && controlsOpen,
    scrollContainerRef: drawerRef,
    surfaceRef: wrapRef,
    stickyHostRef,
    gapPx: 20,
    dependencyKey: metronomeExpanded ? 'met' : 'base',
  });

  const speedDisabled = isPlaying && !canEditTempoLive;
  const loopDisabled = isPlaying && !canToggleLoopLive;
  const isSpeedModified = speed !== 100;

  if (isPortraitPhone && onToggleControls) {
    return (
      <MobileTransportBar
        toolbarLabel={t('tabStrip.playerControlsAria')}
        running={running}
        canStop={canStop}
        looping={looping}
        loopDisabled={loopDisabled}
        controlsOpen={controlsOpen}
        controlsDrawerId={drawerId}
        controlsBtnRef={controlsBtnRef}
        loopButtonRef={loopButtonRef}
        leadingExtra={readerControls ? <GoToStartButton onClick={readerControls.onGoToStart} compact /> : undefined}
        trailingExtra={
          !readerControls && isSpeedModified ? (
            <button
              type="button"
              className={`${mobilePrimitives.tbBtn} ${mobilePrimitives.tbBtnActive} ${mobilePrimitives.mobileSpeedBadge} mono-tabular`}
              aria-expanded={controlsOpen}
              aria-controls={controlsOpen ? drawerId : undefined}
              aria-label={`${t('common.speed')} ${speed}% · ${Math.round(effectiveTempo)} BPM`}
              onClick={onToggleControls}
            >
              <span>{speed}%</span>
            </button>
          ) : undefined
        }
        onPlayPause={onPlayPause}
        onStop={onStop}
        onToggleLoop={onToggleLoop}
        onToggleControls={onToggleControls}
      />
    );
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    setUncontrolledOpen(false);
    controlsBtnRef.current?.focus({ preventScroll: true });
  };

  const speedPill = (
    <button
      type="button"
      className={`${styles.tbBtn} ${styles.mobileSpeedPill} ${controlsOpen || isSpeedModified ? styles.tbBtnActive : ''}`}
      aria-expanded={controlsOpen}
      aria-controls={controlsOpen ? drawerId : undefined}
      aria-label={`${t('common.speed')} ${speed}% · ${Math.round(effectiveTempo)} BPM`}
      onClick={() => setUncontrolledOpen((prev) => !prev)}
    >
      <span>{speed}%</span>
    </button>
  );

  return (
    <div
      ref={(node) => {
        wrapRef.current = node;
        stickyHostRef.current = node?.closest<HTMLElement>('[data-study-sticky-host="true"]') ?? null;
      }}
      className={styles.mobileWrap}
      onKeyDown={controlsOpen ? handleKeyDown : undefined}
    >
      <div
        role="toolbar"
        aria-label={t('tabStrip.playerControlsAria')}
        className={`${styles.mobileEssentialRow} ${readerControls ? styles.readerTransport : ''}`}
      >
        <button
          type="button"
          className={`${styles.tbBtn} ${styles.tbBtnPrimary} ${styles.mobilePlayBtn}`}
          aria-label={t(running ? 'common.pause' : 'common.play')}
          onClick={onPlayPause}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {running ? 'pause' : 'play_arrow'}
          </span>
          <span className={styles.playLabel}>{t(running ? 'common.pause' : 'common.play')}</span>
        </button>

        <button
          type="button"
          className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
          aria-disabled={!canStop}
          aria-label={t('common.stop')}
          onClick={() => {
            if (canStop) onStop();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            stop
          </span>
        </button>

        {readerControls && <GoToStartButton onClick={readerControls.onGoToStart} />}

        <button
          ref={loopButtonRef}
          type="button"
          className={`${styles.tbBtn} ${styles.mobileIconBtn}`}
          aria-pressed={looping}
          aria-disabled={loopDisabled || undefined}
          aria-label={t(looping ? 'songs.loopOn' : 'common.loop')}
          onClick={() => {
            if (!loopDisabled) onToggleLoop();
          }}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            repeat
          </span>
        </button>

        <CountInToggleButton countInBars={countInBars} onToggleCountIn={onToggleCountIn} compact />

        {!readerControls && speedPill}

        <button
          ref={controlsBtnRef}
          type="button"
          className={`${styles.tbBtn} ${styles.mobileExpandBtn}`}
          aria-expanded={controlsOpen}
          aria-controls={controlsOpen ? drawerId : undefined}
          aria-label={controlsOpen ? t('tabStrip.hideBtn') : t('tabStrip.controlsBtn')}
          onClick={() => setUncontrolledOpen((prev) => !prev)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {controlsOpen ? 'expand_less' : 'tune'}
          </span>
        </button>
      </div>

      <div className={styles.mobileSubRow}>
        {mix && <PlaybackMix {...mix} metronomeButton={metronomeButton} />}
        {tempoInput}
        {readerControls && <ReaderRig {...readerControls} />}
        {readerControls && speedPill}
        {showChordTab && onChordTabChange && (
          <label className={styles.tbToggleLabel}>
            <input
              type="checkbox"
              checked={Boolean(chordTabEnabled)}
              onChange={(e) => onChordTabChange(e.target.checked)}
            />
            <span>{t('study.chordTab')}</span>
          </label>
        )}
        {showHeatmap && onHeatmapChange && (
          <label className={styles.tbToggleLabel}>
            <input
              type="checkbox"
              checked={Boolean(heatmapEnabled)}
              disabled={isPlaying}
              onChange={(e) => onHeatmapChange(e.target.checked)}
            />
            <span>{t('study.heatmap')}</span>
          </label>
        )}
      </div>

      {controlsOpen && (
        <div ref={drawerRef} id={drawerId} className={styles.mobileDrawer}>
          <div className={styles.mobileSliderRow}>
            <label htmlFor={speedSliderId} className={styles.speedLabel}>
              {t('common.speed')}
            </label>
            <input
              id={speedSliderId}
              type="range"
              min={MIN_SPEED_PCT}
              max={MAX_SPEED_PCT}
              step={5}
              value={speed}
              disabled={speedDisabled}
              aria-valuetext={`${t('songs.speedValueText', { pct: speed })} · ${Math.round(effectiveTempo)} BPM`}
              title={`${Math.round(effectiveTempo)} BPM`}
              className={styles.speedRange}
              onChange={e => onSpeedChange(e.currentTarget.valueAsNumber, e.currentTarget.matches(':active'))}
              onPointerUp={readerControls?.onSpeedCommit}
            />
            <button
              type="button"
              className={`${styles.speedReadout} ${isSpeedModified ? styles.speedReadoutModified : ''} mono-tabular`}
              disabled={speedDisabled}
              aria-label={`${t('common.speed')} ${speed}%, ${t('songs.clickResetSpeedTitle')}`}
              title={t('songs.clickResetSpeedTitle')}
              onClick={() => onSpeedChange(100)}
            >
              {speed}%
            </button>
          </div>

          <div className={styles.mobileDrawerRow}>
            <div className={styles.speedPresets} role="group" aria-label={t('transcription.speedPresets')}>
              {SPEED_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={styles.speedPill}
                  aria-pressed={speed === pct}
                  disabled={speedDisabled}
                  onClick={() => onSpeedChange(pct)}
                >
                  {pct}%
                </button>
              ))}
            </div>
            {showCreateExercise && onCreateExerciseClick && (
              <button
                type="button"
                className={styles.tbBtn}
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  onCreateExerciseClick(event.currentTarget);
                }}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  add
                </span>
                <span>{t('tabs.createExercise')}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
