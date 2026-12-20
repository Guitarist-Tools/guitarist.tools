import { memo, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SavedRigPreset } from '../../domain/pedalboard';
import { isPlayableTabPreset } from '../../domain/tabPlaybackRig';
import type { TabPlaybackRig } from '../../domain/tabPractice';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import { releasePointerFocus } from '../../utils/keyboardShortcuts';
import { Switch } from '../ui/Primitives';
import styles from './StudyToolbar.module.css';

const SPEED_PRESETS = [50, 75, 90, 100] as const;
const MIN_SPEED_PCT = 25;
const MAX_SPEED_PCT = 150;

interface ReaderControls {
  readonly click: boolean;
  readonly backing: boolean;
  readonly playbackRig: TabPlaybackRig;
  readonly savedRigs: readonly SavedRigPreset[];
  readonly onClickChange: (enabled: boolean) => void;
  readonly onBackingChange: (enabled: boolean) => void;
  readonly onPlaybackRigChange: (choice: TabPlaybackRig) => void;
  readonly onSpeedCommit: () => void;
  readonly onGoToStart: () => void;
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
  readonly tempoInput: ReactNode;
  readonly metronomeButton: ReactNode;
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

function GoToStartButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  const label = t('tabs.goToStart');
  return (
    <button
      type="button"
      className={`${styles.tbBtn} ${styles.startBtn}`}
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

function ReaderMix({
  click, backing, playbackRig, savedRigs, onClickChange, onBackingChange, onPlaybackRigChange,
}: ReaderControls) {
  const { t } = useI18n();
  const clickLabel = t('metronome.click');
  const backingLabel = t('study.backing');
  const presets = savedRigs.filter(isPlayableTabPreset);
  const missing = playbackRig.startsWith('preset:') && !presets.some(rig => playbackRig === `preset:${rig.id}`);
  return (
    <div className={styles.readerMix}>
      <Switch checked={click} onChange={onClickChange} ariaLabel={clickLabel}
        onLabel={clickLabel} offLabel={clickLabel} />
      <Switch checked={backing} onChange={onBackingChange} ariaLabel={backingLabel}
        onLabel={backingLabel} offLabel={backingLabel} />
      <label className={styles.playbackRig}>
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
    </div>
  );
}

function CountInToggleButton({
  countInBars,
  onToggleCountIn,
  compact = false,
}: {
  readonly countInBars: number;
  readonly onToggleCountIn: () => void;
  readonly compact?: boolean;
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
      className={compact ? `${styles.tbBtn} ${styles.mobileIconBtn}` : styles.tbBtn}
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

/**
 * Reordered, WAI-ARIA grouped transport & tempo toolbar for StudyPlayer matching
 * the Tabs UI mental model: Transport (Play, Stop, Loop, Count-In, Metronome) → Tempo & Speed → Context.
 */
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
  metronomeExpanded,
  tempoInput,
  metronomeButton,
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
        {!metronomeExpanded && tempoInput}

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
            aria-valuetext={t('songs.speedValueText', { pct: speed })}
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
      </div>

      {/* Group 3 — Contextual Actions */}
      {(showChordTab || showCreateExercise || showHeatmap) && (
        <div className={`${styles.cluster} ${styles.clusterEnd}`}>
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

        {metronomeButton}
      </div>

      {readerControls && <ReaderMix {...readerControls} />}

      {!readerControls && <span className={styles.divider} role="separator" aria-orientation="vertical" />}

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
  tempoInput,
  metronomeButton,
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
  const [controlsOpen, setControlsOpen] = useState(false);
  const drawerId = useId();
  const speedSliderId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const stickyHostRef = useRef<HTMLElement | null>(null);
  const controlsBtnRef = useRef<HTMLButtonElement | null>(null);

  useViewportClearanceMaxHeight({
    active: controlsOpen,
    scrollContainerRef: drawerRef,
    surfaceRef: wrapRef,
    stickyHostRef,
    gapPx: 20,
    dependencyKey: metronomeExpanded ? 'met' : 'base',
  });

  const speedDisabled = isPlaying && !canEditTempoLive;
  const loopDisabled = isPlaying && !canToggleLoopLive;
  const isSpeedModified = speed !== 100;

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    setControlsOpen(false);
    controlsBtnRef.current?.focus({ preventScroll: true });
  };

  const speedPill = (
    <button
      type="button"
      className={`${styles.tbBtn} ${styles.mobileSpeedPill} ${controlsOpen || isSpeedModified ? styles.tbBtnActive : ''}`}
      aria-expanded={controlsOpen}
      aria-controls={controlsOpen ? drawerId : undefined}
      aria-label={`${t('common.speed')} ${speed}% · ${Math.round(effectiveTempo)} BPM`}
      onClick={() => setControlsOpen((prev) => !prev)}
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
          onClick={() => setControlsOpen((prev) => !prev)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {controlsOpen ? 'expand_less' : 'tune'}
          </span>
        </button>
      </div>

      <div className={styles.mobileSubRow}>
        {readerControls && metronomeButton}
        {!metronomeExpanded && tempoInput}
        {!readerControls && metronomeButton}
        {readerControls && <ReaderMix {...readerControls} />}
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
              aria-valuetext={t('songs.speedValueText', { pct: speed })}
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
