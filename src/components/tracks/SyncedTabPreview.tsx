import { useI18n } from '../../i18n/useI18n';
import { memo, useCallback, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabLoopRange, TabPos } from '../../audio/guitarSynth';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  clampSyncedTabZoom,
  DEFAULT_SYNCED_TAB_ZOOM,
  MAX_SYNCED_TAB_ZOOM,
  MIN_SYNCED_TAB_ZOOM,
  SYNCED_TAB_ZOOM_STEP,
} from '../../domain/trackStudioPrefs';
import { useIsPhone } from '../../hooks/useIsPhone';
import {
  resolveSyncedTabCursor,
  resolveSyncedTabPositionToSeconds,
  resolveTabLoopToTrackLoop,
  resolveTrackLoopToTabLoop,
  type SyncedBarTiming,
  type SyncedTabCandidate,
  type TabSyncResult,
} from '../../tracks/tabSyncMath';
import type { TrackLoopRange } from '../../tracks/trackLoopMath';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import { TabSheetView } from '../tabs/TabSheetView';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './SyncedTabPreview.module.css';

const EMPTY_MATCH_MAP: Record<string, 'hit' | 'miss'> = {};

interface SyncedTabPreviewProps {
  readonly candidates: readonly SyncedTabCandidate[];
  readonly selectedKey: string;
  readonly autoMatchedKey: string | null;
  readonly activeSync: TabSyncResult | null;
  readonly fallbackBarTimings?: readonly SyncedBarTiming[];
  readonly isPendingSync: boolean;
  readonly syncError: string | null;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly songDuration: number;
  readonly loopEnabled: boolean;
  readonly loopRange: TrackLoopRange | null;
  readonly tabZoom: number;
  readonly expanded: boolean;
  readonly userOffsetSec: number;
  readonly onTabZoomChange: (nextZoom: number) => void;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onUserOffsetSecChange: (offsetSec: number) => void;
  readonly onSelectKey: (key: string) => void;
  readonly onForceResync: () => void;
  readonly onClearSyncError: () => void;
  readonly onSeekSong: (timeSeconds: number) => void;
  readonly onDraftLoopChange: (next: TrackLoopRange | null) => void;
  readonly onCommitLoopRange: (next: TrackLoopRange) => void;
  readonly onClose: () => void;
}

interface SyncedTabSheetContentProps {
  readonly tab: SyncedTabCandidate;
  readonly barTimings: readonly SyncedBarTiming[];
  readonly userOffsetSec: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly loopEnabled: boolean;
  readonly tabLoopRange: TabLoopRange | null;
  readonly expanded: boolean;
  readonly tabZoom: number;
  readonly onDraftTabLoopChange: (next: TabLoopRange | null) => void;
  readonly onCommitTabLoopChange: (next: TabLoopRange) => void;
  readonly onJumpToPos: (pos: TabPos) => void;
}

function formatOffsetMs(offsetSec: number): string {
  const ms = Math.round(offsetSec * 1000);
  if (ms === 0) return '0 ms';
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

/**
 * Strictly memoized fixed-size compact tab sheet renderer that bridges the audio clock directly
 * to TabSheetView's imperative cursor highlighter — ZERO React re-renders during playback!
 */
const SyncedTabSheetContent = memo(function SyncedTabSheetContent({
  tab,
  barTimings,
  userOffsetSec,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  loopEnabled,
  tabLoopRange,
  expanded,
  tabZoom,
  onDraftTabLoopChange,
  onCommitTabLoopChange,
  onJumpToPos,
}: SyncedTabSheetContentProps) {
  const { t } = useI18n();
  const barCounterRef = useRef<HTMLSpanElement | null>(null);

  const subscribeCursor = useCallback(
    (listener: (pos: TabPos | null) => void) => {
      let lastBar = -1;
      let lastStep = -1;
      const syncCursor = (timeSec: number) => {
        const next =
          barTimings.length > 0
            ? resolveSyncedTabCursor(timeSec, barTimings, tab.bars, userOffsetSec)
            : null;
        const nextBar = next?.bar ?? -1;
        const nextStep = next?.step ?? -1;
        if (nextBar === lastBar && nextStep === lastStep) return;
        const barChanged = nextBar !== lastBar;
        lastBar = nextBar;
        lastStep = nextStep;
        listener(nextBar >= 0 && nextStep >= 0 ? { bar: nextBar, step: nextStep } : null);
        if (barChanged && barCounterRef.current) {
          if (nextBar >= 0) {
            const matchedBar = tab.bars.find((b) => b.index === nextBar) ?? tab.bars[nextBar];
            const barNum = matchedBar?.barNumber ?? nextBar + 1;
            barCounterRef.current.textContent = t('syncedTab.barCounter', {
              bar: barNum,
              total: tab.bars.length,
            });
          } else {
            barCounterRef.current.textContent = '';
          }
        }
      };
      syncCursor(getCurrentTime());
      return subscribeTime(syncCursor);
    },
    [barTimings, tab.bars, userOffsetSec, getCurrentTime, subscribeTime, t],
  );

  const safeZoom = clampSyncedTabZoom(tabZoom);

  const viewportStyle = useMemo(
    () =>
      ({
        blockSize: expanded
          ? undefined
          : `min(44rem, calc(29.5rem * ${Math.max(0.8, Math.min(1.5, safeZoom))}))`,
      }) as CSSProperties,
    [expanded, safeZoom],
  );

  const isBassTab = tab.instrument === 'bass' || tab.role === 'bass';
  return (
    <>
      <div
        className={expanded ? styles.viewportExpanded : styles.viewportCompact}
        style={viewportStyle}
        data-tab-scroll-viewport="true"
        role="region"
        aria-label={
          isBassTab
            ? t('syncedTab.bassViewportAria')
            : t('syncedTab.guitarViewportAria')
        }
      >
        <TabSheetView
          bars={tab.bars}
          bpm={tab.bpm}
          tuning={tab.tuning}
          activeCursor={null}
          subscribeCursor={subscribeCursor}
          matchMap={EMPTY_MATCH_MAP}
          loopEnabled={loopEnabled}
          loopRange={tabLoopRange}
          isPlaying={isPlaying}
          zoom={safeZoom}
          showTopMeta={false}
          autoScrollMode="container-top"
          onDraftLoopRangeChange={onDraftTabLoopChange}
          onLoopRangeChange={onCommitTabLoopChange}
          onJumpToPos={onJumpToPos}
        />
      </div>
      <div className={styles.hintFooter}>
        <span>
          {loopEnabled ? t('syncedTab.hintLoop') : t('syncedTab.hintSeek')}
        </span>
        <span ref={barCounterRef} className="mono-tabular" />
      </div>
    </>
  );
});

export const SyncedTabPreview = memo(function SyncedTabPreview({
  candidates,
  selectedKey,
  autoMatchedKey,
  activeSync,
  fallbackBarTimings = [],
  isPendingSync,
  syncError,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  songDuration,
  loopEnabled,
  loopRange,
  tabZoom,
  expanded,
  userOffsetSec,
  onTabZoomChange,
  onExpandedChange,
  onUserOffsetSecChange,
  onSelectKey,
  onForceResync,
  onClearSyncError,
  onSeekSong,
  onDraftLoopChange,
  onCommitLoopRange,
  onClose,
}: SyncedTabPreviewProps) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const { isMobileNativeApp } = getRuntimeCapabilities();
  const selectId = useId();
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);

  const selectedTab = useMemo(
    () => candidates.find((c) => c.key === selectedKey) ?? null,
    [candidates, selectedKey],
  );

  // Use audio-synced timings when ready; fall back to beat-map-estimated or BPM timings so
  // clicking anywhere on the tab immediately moves the cursor and navigates the song.
  const effectiveBarTimings = useMemo<readonly SyncedBarTiming[]>(() => {
    if (activeSync && Array.isArray(activeSync.bars) && activeSync.bars.length > 0) return activeSync.bars;
    if (fallbackBarTimings.length > 0) return fallbackBarTimings;
    if (!selectedTab || selectedTab.bars.length === 0) return [];
    let currentBpm = Math.max(35, Math.min(320, selectedTab.bpm || 120));
    let cursorSec = 0;
    return selectedTab.bars.map((bar, idx) => {
      if (bar.bpm && bar.bpm >= 35) {
        currentBpm = Math.max(35, Math.min(320, bar.bpm));
      }
      const beats = Math.max(0.5, bar.beats || 4);
      const dur = beats * (60 / currentBpm);
      const startSec = cursorSec;
      cursorSec += dur;
      return { bar_index: idx, start_sec: startSec, end_sec: cursorSec };
    });
  }, [activeSync, fallbackBarTimings, selectedTab]);

  const handleJumpToPos = useCallback(
    (pos: TabPos) => {
      if (!selectedTab || effectiveBarTimings.length === 0) return;
      const targetSec = resolveSyncedTabPositionToSeconds(
        pos,
        effectiveBarTimings,
        selectedTab.bars,
        userOffsetSec,
      );
      if (targetSec !== null) {
        onSeekSong(targetSec);
      }
    },
    [selectedTab, effectiveBarTimings, userOffsetSec, onSeekSong],
  );

  const tabLoopRange = useMemo<TabLoopRange | null>(() => {
    if (!selectedTab || effectiveBarTimings.length === 0 || !loopRange) return null;
    return resolveTrackLoopToTabLoop(
      loopRange,
      effectiveBarTimings,
      selectedTab.bars,
      userOffsetSec,
    );
  }, [selectedTab, effectiveBarTimings, loopRange, userOffsetSec]);

  const handleDraftTabLoopChange = useCallback(
    (nextTabLoop: TabLoopRange | null) => {
      if (!nextTabLoop || !selectedTab || effectiveBarTimings.length === 0 || songDuration <= 0) {
        onDraftLoopChange(null);
        return;
      }
      const nextTrackLoop = resolveTabLoopToTrackLoop(
        nextTabLoop,
        effectiveBarTimings,
        selectedTab.bars,
        songDuration,
        userOffsetSec,
      );
      onDraftLoopChange(nextTrackLoop);
    },
    [selectedTab, effectiveBarTimings, songDuration, userOffsetSec, onDraftLoopChange],
  );

  const handleCommitTabLoopChange = useCallback(
    (nextTabLoop: TabLoopRange) => {
      if (!selectedTab || effectiveBarTimings.length === 0 || songDuration <= 0) return;
      const nextTrackLoop = resolveTabLoopToTrackLoop(
        nextTabLoop,
        effectiveBarTimings,
        selectedTab.bars,
        songDuration,
        userOffsetSec,
      );
      if (nextTrackLoop) {
        onCommitLoopRange(nextTrackLoop);
      }
    },
    [selectedTab, effectiveBarTimings, songDuration, userOffsetSec, onCommitLoopRange],
  );

  const safeTabZoom = clampSyncedTabZoom(tabZoom);
  const confidencePct = activeSync ? Math.round(activeSync.confidence * 100) : null;
  const alignmentSummary = activeSync
    ? activeSync.alignment_mode === 'measure_locked'
      ? t('syncedTab.alignMeasureLocked')
      : activeSync.alignment_mode === 'beat_hsmm'
        ? t('syncedTab.alignBeatAnchored')
        : t('syncedTab.alignAudioDtw')
    : null;
  const warningsText = activeSync?.alignment_warnings?.length
    ? activeSync.alignment_warnings.join(' ')
    : null;

  const isBassSync = selectedTab?.instrument === 'bass' || selectedTab?.role === 'bass';
  const showControlsBar = !isPhone || mobileControlsOpen || !selectedTab;
  const hasBeatSyncFallback = !activeSync && fallbackBarTimings.length > 0;

  return (
    <Card className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={`material-symbols-outlined ${styles.titleIcon}`} aria-hidden="true">
            library_music
          </span>
          <h2 className={styles.heading}>{t('songs.syncedTabs')}</h2>
          {isPendingSync ? (
            <Badge tone="info">
              {isPhone
                ? t('syncedTab.syncingShort')
                : isBassSync
                  ? t('syncedTab.syncingBass')
                  : t('syncedTab.syncingGuitar')}
            </Badge>
          ) : activeSync ? (
            <Badge
              tone={confidencePct !== null && confidencePct < 45 ? 'danger' : 'success'}
            >
              {isPhone
                ? t('syncedTab.pctSynced', { pct: confidencePct ?? 0 })
                : `${alignmentSummary} · ${confidencePct}% (${activeSync.stem_used})`}
            </Badge>
          ) : selectedTab ? (
            <Badge tone={hasBeatSyncFallback ? 'success' : 'neutral'}>
              {hasBeatSyncFallback ? t('syncedTab.beatSynced') : t('syncedTab.ready')}
            </Badge>
          ) : (
            <Badge tone="neutral">{t('syncedTab.selectTab')}</Badge>
          )}
          {!isPhone && selectedTab && selectedTab.key === autoMatchedKey && (
            <Badge tone="accent">{t('syncedTab.autoMatched')}</Badge>
          )}
          {!isPhone && warningsText && (
            <span title={warningsText}>
              <Badge tone="info">{t('syncedTab.alignmentNote')}</Badge>
            </span>
          )}
        </div>

        <div className={styles.actionsRight}>
          {isPhone && selectedTab && (
            <Button
              variant={mobileControlsOpen ? 'secondary' : 'ghost'}
              size="sm"
              icon="tune"
              aria-expanded={mobileControlsOpen}
              aria-label={t('syncedTab.mobileOptionsAria')}
              onClick={() => setMobileControlsOpen((prev) => !prev)}
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            icon={expanded ? 'unfold_less' : 'unfold_more'}
            aria-label={
              isPhone
                ? expanded
                  ? t('syncedTab.compactViewAria')
                  : t('syncedTab.expandViewAria')
                : undefined
            }
            onClick={() => onExpandedChange(!expanded)}
          >
            {isPhone ? null : expanded ? (
              <>
                {t('syncedTab.threeRowView')}
                <span className="sr-only">{t('syncedTab.compactViewSr')}</span>
              </>
            ) : (
              <>
                {t('syncedTab.expand')}
                <span className="sr-only">{t('syncedTab.tabViewSr')}</span>
              </>
            )}
          </Button>
          {selectedTab && !isMobileNativeApp && (
            <Button
              variant="ghost"
              size="sm"
              icon="sync"
              disabled={isPendingSync}
              aria-label={isPhone ? t('syncedTab.resync') : undefined}
              title={
                isBassSync ? t('syncedTab.resyncBassTitle') : t('syncedTab.resyncGuitarTitle')
              }
              onClick={onForceResync}
            >
              {isPhone ? null : t('syncedTab.resync')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            aria-label={isPhone ? t('syncedTab.closeAria') : undefined}
            onClick={onClose}
          >
            {isPhone ? null : (
              <>
                {t('common.close')}
                <span className="sr-only">{t('syncedTab.closeSr')}</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {showControlsBar && (
      <div className={styles.controlsBar}>
        <div className={styles.selectorGroup}>
          <label htmlFor={selectId} className={styles.selectLabel}>
            {t('syncedTab.tabSource')}
          </label>
          <select
            id={selectId}
            className={styles.select}
            value={selectedKey}
            onChange={(e) => {
              onClearSyncError();
              onUserOffsetSecChange(0);
              onSelectKey(e.target.value);
            }}
          >
            {candidates.length === 0 ? (
              <option value="">{t('syncedTab.noTabsOption')}</option>
            ) : (
              <>
                {!selectedKey && <option value="">{t('syncedTab.chooseTabOption')}</option>}
                {candidates.map((cand) => (
                  <option key={cand.key} value={cand.key}>
                    {cand.title}
                    {cand.artist ? ` — ${cand.artist}` : ''} · {cand.trackName} (
                    {t('syncedTab.barsCount', { count: cand.bars.length })})
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {selectedTab && (
          <div className={styles.rightControls}>
            <div className={styles.offsetGroup} role="group" aria-label={t('syncedTab.zoomControlsAria')}>
              <span className={styles.selectLabel}>{t('syncedTab.tabZoom')}</span>
              <div className={styles.stepperGroup}>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  disabled={safeTabZoom <= MIN_SYNCED_TAB_ZOOM + 0.001}
                  aria-label={t('syncedTab.zoomOutAria')}
                  title={t('syncedTab.zoomOutGlobalTitle')}
                  onClick={() => onTabZoomChange(safeTabZoom - SYNCED_TAB_ZOOM_STEP)}
                >
                  −
                </button>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  title={t('syncedTab.zoomResetTitle')}
                  onClick={() => onTabZoomChange(DEFAULT_SYNCED_TAB_ZOOM)}
                >
                  <span className={styles.offsetReadout}>{Math.round(safeTabZoom * 100)}%</span>
                </button>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  disabled={safeTabZoom >= MAX_SYNCED_TAB_ZOOM - 0.001}
                  aria-label={t('syncedTab.zoomInAria')}
                  title={t('syncedTab.zoomInGlobalTitle')}
                  onClick={() => onTabZoomChange(safeTabZoom + SYNCED_TAB_ZOOM_STEP)}
                >
                  +
                </button>
              </div>
            </div>

            <div className={styles.offsetGroup} role="group" aria-label={t('syncedTab.nudgeControlsAria')}>
              <span className={styles.selectLabel}>{t('syncedTab.syncNudge')}</span>
              <div className={styles.stepperGroup}>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  title={t('syncedTab.nudgeEarlierTitle')}
                  onClick={() => onUserOffsetSecChange(Math.max(-2, userOffsetSec - 0.05))}
                >
                  -50ms
                </button>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  title={t('syncedTab.nudgeResetTitle')}
                  onClick={() => onUserOffsetSecChange(0)}
                >
                  <span className={styles.offsetReadout}>{formatOffsetMs(userOffsetSec)}</span>
                </button>
                <button
                  type="button"
                  className={styles.nudgeBtn}
                  title={t('syncedTab.nudgeLaterTitle')}
                  onClick={() => onUserOffsetSecChange(Math.min(2, userOffsetSec + 0.05))}
                >
                  +50ms
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {syncError && (
        <div role="alert" className={styles.errorBox}>
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
          <span>{syncError}</span>
        </div>
      )}

      {selectedTab ? (
        <SyncedTabSheetContent
          tab={selectedTab}
          barTimings={effectiveBarTimings}
          userOffsetSec={userOffsetSec}
          getCurrentTime={getCurrentTime}
          subscribeTime={subscribeTime}
          isPlaying={isPlaying}
          loopEnabled={loopEnabled || tabLoopRange !== null}
          tabLoopRange={tabLoopRange}
          expanded={expanded}
          tabZoom={safeTabZoom}
          onDraftTabLoopChange={handleDraftTabLoopChange}
          onCommitTabLoopChange={handleCommitTabLoopChange}
          onJumpToPos={handleJumpToPos}
        />
      ) : (
        <div className={styles.statusNote}>
          <span className="material-symbols-outlined" aria-hidden="true">
            info
          </span>
          <span>
            {candidates.length === 0
              ? t('songs.tabNeeded')
              : t('songs.tabUnmatched')}
          </span>
        </div>
      )}
    </Card>
  );
});
