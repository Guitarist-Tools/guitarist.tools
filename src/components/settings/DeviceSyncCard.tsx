import { useId, useMemo } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { revealDesktopRecording } from '../../recordings/mobileRecordingApi';
import {
  formatRecordingSize,
  formatTakeDuration,
  getCaptureModeLabelKey,
} from '../../recordings/mobileRecordingMath';
import { usePractice } from '../../state/store';
import {
  collectRoutineSongIds,
  computeLocalSyncSnapshot,
  formatSyncSummary,
} from '../../sync/syncApi';
import type { TrackJobRecord } from '../../tracks/types';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Badge, Button, Card, ModalDialog, Switch } from '../ui/Primitives';
import styles from './DeviceSyncCard.module.css';
import { HostSyncSection } from './HostSyncSection';
import { PairedPeersSection } from './PairedPeersSection';
import { PairPeerForm } from './PairPeerForm';
import { useDeviceSyncController } from './useDeviceSyncController';

interface DeviceSyncCardProps {
  /** Optional callback invoked after songs finish downloading (used by Mobile Songs Studio). */
  readonly onSongsSynced?: (downloadedJob?: TrackJobRecord) => void;
  /** Shows the mobile-first pairing flow even in browser preview for testing & inspection. */
  readonly forceMobileClientPreview?: boolean;
  /** Strips outer card border and duplicate title when rendered inside a modal or sheet. */
  readonly embedded?: boolean;
}

function formatLastSync(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function DeviceSyncCard({
  onSongsSynced,
  forceMobileClientPreview = false,
  embedded = false,
}: DeviceSyncCardProps) {
  const { t } = useI18n();
  const { data, webAutosavePaused } = usePractice();
  const caps = getRuntimeCapabilities();
  const instrumentSyncId = useId();
  const isNative = caps.isDesktopApp;
  const isMobileRole = caps.isMobileNativeApp || forceMobileClientPreview;

  const ctrl = useDeviceSyncController({
    isNative,
    isMobileRole,
    webAutosavePaused: Boolean(webAutosavePaused),
    onSongsSynced,
  });

  const visibleError =
    !webAutosavePaused && ctrl.error === t('practice.autosavePaused') ? null : ctrl.error;
  const localSnapshot = useMemo(() => computeLocalSyncSnapshot(data), [data]);
  const routineSongIds = useMemo(
    () => collectRoutineSongIds(data.customWorkouts),
    [data.customWorkouts],
  );
  const lastSyncLabel = formatLastSync(
    ctrl.lastSyncResult?.syncedAtIso ?? ctrl.status?.lastSyncIso ?? null,
  );
  const pairedClients = Array.isArray(ctrl.status?.pairedClients) ? ctrl.status.pairedClients : [];
  const hasAnyPairing = ctrl.pairedPeers.length > 0 || pairedClients.length > 0;
  const Subheading = embedded ? 'h3' : 'h4';

  const statusBadge = hasAnyPairing ? (
    <Badge tone="success">{t('sync.pairedBadge')}</Badge>
  ) : ctrl.status?.serverRunning ? (
    <Badge tone="accent">{t('sync.listeningBadge')}</Badge>
  ) : (
    <Badge tone="neutral">{t('sync.localWifiBadge')}</Badge>
  );

  const pairFormElement = (
    <PairPeerForm
      isMobileRole={isMobileRole}
      hostInput={ctrl.hostInput}
      pinInput={ctrl.pinInput}
      busyAction={ctrl.busyAction}
      scannerOpen={ctrl.scannerOpen}
      discoveredPeers={ctrl.discoveredPeers}
      hasScannedNetwork={ctrl.hasScannedNetwork}
      onHostChange={ctrl.setHostInput}
      onPinChange={ctrl.setPinInput}
      onPair={(h, p) => void ctrl.handlePair(h, p)}
      onDiscoverPeers={() => void ctrl.handleDiscoverPeers()}
      onOpenScanner={() => {
        ctrl.setError(null);
        ctrl.setScannerOpen(true);
      }}
      onCloseScanner={() => ctrl.setScannerOpen(false)}
      onQrScanned={ctrl.handleQrScanned}
    />
  );

  const isMobileHostCollapsed =
    isMobileRole && !ctrl.status?.serverRunning && pairedClients.length === 0;

  const hostSectionElement = (
    <HostSyncSection
      headingTag={Subheading}
      hideHeading={isMobileHostCollapsed}
      status={ctrl.status}
      pairedClients={pairedClients}
      lastSyncLabel={lastSyncLabel}
      busyAction={ctrl.busyAction}
      onStartHost={() => void ctrl.handleStartHost()}
      onStopHost={() => void ctrl.handleStopHost()}
      onForgetPairedClients={() => void ctrl.handleForgetPairedClients()}
    />
  );

  const cardContent = (
    <>
      <div className={styles.header}>
        <div className={styles.headerCopy}>
          {!embedded && <h3 className={styles.title}>{t('sync.title')}</h3>}
          <p className={styles.subtitle}>
            {isMobileRole ? t('sync.mobileSubtitle') : t('sync.desktopSubtitle')}
          </p>
        </div>
        {statusBadge}
      </div>

      <dl className={styles.scopeGrid} aria-label={t('sync.scopeLabel')}>
        <div className={styles.scopeItem}>
          <dt className={styles.scopeLabel}>{t('sync.scopeRoutines')}</dt>
          <dd className={`${styles.scopeValue} mono-tabular`}>
            {localSnapshot.routineCount}{' '}
            {localSnapshot.routineCount === 1
              ? t('sync.scopeRoutineOne')
              : t('sync.scopeRoutineMany')}
            {' · '}
            {localSnapshot.routineExerciseCount}{' '}
            {localSnapshot.routineExerciseCount === 1
              ? t('common.exercise')
              : t('common.exercises')}
          </dd>
        </div>
        <div className={styles.scopeItem}>
          <dt className={styles.scopeLabel}>{t('sync.scopeStats')}</dt>
          <dd className={`${styles.scopeValue} mono-tabular`}>
            {localSnapshot.statsCount} {t('sync.scopeLogged')}
          </dd>
        </div>
        <div className={styles.scopeItem}>
          <dt className={styles.scopeLabel}>{t('sync.scopeProgress')}</dt>
          <dd className={`${styles.scopeValue} mono-tabular`}>
            {localSnapshot.bpmRecordCount} BPM · {localSnapshot.graduatedStageCount}{' '}
            {t('sync.scopeStages')}
          </dd>
        </div>
      </dl>

      {ctrl.lastSyncResult && (
        <div className={styles.syncResultBanner} role="status" aria-live="polite">
          <span className="material-symbols-outlined" aria-hidden="true">
            check_circle
          </span>
          <span className={styles.syncResultText}>
            {lastSyncLabel ? `${lastSyncLabel} · ` : ''}
            {formatSyncSummary(ctrl.lastSyncResult.summary, ctrl.lastSyncResult.pushedSummary, t)}
          </span>
        </div>
      )}

      {isNative && ctrl.status && (
        <div>
          <div className={styles.songsHeader}>
            <Subheading className={styles.songsTitle} id={instrumentSyncId}>
              {t('sync.instrumentPreferences')}
            </Subheading>
            <Switch
              checked={ctrl.status.syncInstrumentPreferences ?? false}
              disabled={ctrl.busyAction !== null}
              ariaLabelledBy={instrumentSyncId}
              ariaDescribedBy={`${instrumentSyncId}-help`}
              onChange={(checked) => void ctrl.handleInstrumentSync(checked)}
            />
          </div>
          <p className={styles.subtitle} id={`${instrumentSyncId}-help`}>
            {t('sync.instrumentPreferencesHelp')}
          </p>
        </div>
      )}

      {ctrl.pairedPeers.length > 0 && (
        <PairedPeersSection
          headingTag={Subheading}
          peers={ctrl.pairedPeers}
          activePeerId={ctrl.activePeerId}
          fallbackLastSyncLabel={lastSyncLabel}
          busyAction={ctrl.busyAction}
          remoteSongs={ctrl.remoteSongs}
          remoteRigs={ctrl.remoteRigs}
          routineSongIds={routineSongIds}
          songProgress={ctrl.songProgress}
          onSelectPeer={(id) => void ctrl.handleSelectPeer(id)}
          onSyncPeer={(id) => void ctrl.handleTwoWaySync(id)}
          onSyncAllPeers={() => void ctrl.handleSyncAllPeers()}
          onRefresh={() => void ctrl.refreshStatus(ctrl.activePeerId)}
          onUnpairPeer={(id) => void ctrl.handleUnpairPeer(id)}
          onDownloadSong={(song) => void ctrl.handleDownloadSong(song)}
          onRequestDeleteSong={ctrl.setPendingDeleteSong}
          onSyncAllSongs={() => void ctrl.handleSyncAllSongs()}
          onDownloadRig={(rig) => void ctrl.handleDownloadRig(rig)}
          onSyncAllRigs={() => void ctrl.handleSyncAllRigs()}
        />
      )}

      {ctrl.pairedPeers.length > 0 ? (
        <details className={styles.pairDisclosure}>
          <summary className={styles.pairDisclosureSummary}>
            <span className="material-symbols-outlined" aria-hidden="true">
              phonelink_ring
            </span>
            <span>{t('sync.pairAnotherDevice')}</span>
          </summary>
          <div className={styles.pairDisclosureBody}>{pairFormElement}</div>
        </details>
      ) : (
        <section className={styles.syncSection}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionCopy}>
              <Subheading className={styles.songsTitle}>{t('sync.connectTitle')}</Subheading>
              <p className={styles.subtitle}>{t('sync.connectHelp')}</p>
            </div>
          </div>
          {pairFormElement}
        </section>
      )}

      {isNative &&
        (isMobileHostCollapsed ? (
          <MobileDisclosure label={t('sync.shareTitle')} icon="phonelink_setup">
            {hostSectionElement}
          </MobileDisclosure>
        ) : (
          hostSectionElement
        ))}

      {!isMobileRole && isNative && ctrl.syncedRecordings.length > 0 && (
        <div className={styles.songsSection}>
          <div className={styles.songsHeader}>
            <Subheading className={styles.songsTitle}>
              {t('sync.syncedRecordings')} ({ctrl.syncedRecordings.length})
            </Subheading>
            <Button
              variant="secondary"
              size="sm"
              icon="folder_open"
              onClick={() => void revealDesktopRecording()}
            >
              {t('settings.storage.open')}
            </Button>
          </div>
          <div className={styles.songList}>
            {ctrl.syncedRecordings.slice(0, 8).map((take) => (
              <div key={take.id} className={styles.songRow}>
                <div className={styles.songInfo}>
                  <span className={styles.songTitleRow}>
                    <span className={styles.songTitle}>{take.title}</span>
                    <Badge tone="neutral">{t(getCaptureModeLabelKey(take.captureMode))}</Badge>
                  </span>
                  <span className={styles.songMeta}>
                    {take.source === 'song_take'
                      ? (take.songTitle ?? t('sync.songTake'))
                      : (take.rigName ?? t('sync.rigJam'))}{' '}
                    · {formatTakeDuration(take.durationSec)} ·{' '}
                    {formatRecordingSize(take.totalBytes)}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="folder_open"
                  onClick={() => void revealDesktopRecording(take.id)}
                >
                  {t('sync.reveal')}
                  <span className="sr-only"> {take.title}</span>
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {visibleError && (
        <p className={styles.errorText} role="alert">
          {visibleError}
        </p>
      )}

      <ModalDialog
        open={Boolean(ctrl.pendingDeleteSong)}
        title={t('songs.removePhone')}
        onClose={() => ctrl.setPendingDeleteSong(null)}
        footer={
          <>
            <Button variant="secondary" autoFocus onClick={() => ctrl.setPendingDeleteSong(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={ctrl.busyAction !== null}
              onClick={() => void ctrl.handleConfirmRemoveSyncedSong()}
            >
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          {t('songs.removeLocal', { title: ctrl.pendingDeleteSong?.title ?? '' })}
        </p>
      </ModalDialog>
    </>
  );

  if (embedded) {
    return <div className={styles.embeddedWrap}>{cardContent}</div>;
  }

  return <Card className={styles.card}>{cardContent}</Card>;
}
