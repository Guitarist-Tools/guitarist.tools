import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MobileRecordingBanner,
  MobileRecordingDock,
} from '../components/recordings/MobileRecordingDock';
import { MobileRecordingsLibrary } from '../components/recordings/MobileRecordingsLibrary';
import {
  deleteMobileRecording,
  discardMobileRecording,
  getMobileRecordingStatus,
  listMobileRecordings,
  setPreviewRecordings,
  startMobileRecording,
  stopMobileRecording,
  syncAllMobileRecordings,
  trimMobileRecording,
  updateMobileRecording,
} from './mobileRecordingApi';

beforeEach(() => {
  setPreviewRecordings([]);
});

describe('mobile recording API lifecycle & SSR components', () => {
  it('round-trips start -> live status -> stop -> rename -> star -> trim -> sync -> delete', async () => {
    const id = await startMobileRecording({
      source: 'rig_jam',
      captureMode: 'rig_di',
      rigName: '5153 Lead',
    });
    expect(id).toBeTruthy();

    const live = await getMobileRecordingStatus();
    expect(live.active).toBe(true);
    expect(live.sampleRate).toBe(48_000);

    const saved = await stopMobileRecording([{ id: 'm1', timeSec: 1.0, label: 'Main Riff' }]);
    expect(saved.id).toBe(id);
    expect(saved.hasDryDi).toBe(true);
    expect(saved.markers).toHaveLength(1);
    expect(saved.syncedToDesktop).toBe(false);

    const updated = await updateMobileRecording({
      id: saved.id,
      title: 'Lead Take Final',
      starred: true,
    });
    expect(updated.title).toBe('Lead Take Final');
    expect(updated.starred).toBe(true);

    const trimmed = await trimMobileRecording({ id: saved.id, startSec: 0.2, endSec: 1.0 });
    expect(trimmed.durationSec).toBeCloseTo(0.8, 2);
    expect(trimmed.syncedToDesktop).toBe(false);

    const syncRes = await syncAllMobileRecordings();
    expect(syncRes.syncedCount).toBe(1);
    const afterSync = await listMobileRecordings();
    expect(afterSync[0]?.syncedToDesktop).toBe(true);

    await deleteMobileRecording(saved.id);
    expect(await listMobileRecordings()).toHaveLength(0);
  });

  it('discards an in-progress take cleanly without saving', async () => {
    await startMobileRecording({
      source: 'song_take',
      captureMode: 'rig_mix',
      songId: 'job-1',
      songTitle: 'The Trooper',
    });
    await discardMobileRecording();
    expect((await getMobileRecordingStatus()).active).toBe(false);
    expect(await listMobileRecordings()).toHaveLength(0);
  });

  it('renders accessible markup for live banner, dock, and recordings library', () => {
    const bannerHtml = renderToStaticMarkup(
      <MobileRecordingBanner
        isCountIn={false}
        countInBeat={0}
        liveStatus={{
          active: true,
          elapsedSec: 12.4,
          sampleRate: 48_000,
          framesCaptured: 595_200,
          droppedFrames: 0,
          wetPeak: 0.64,
          dryPeak: 0.42,
          clipped: false,
          recentPeaks: [0.3, 0.6],
        }}
        fadersLocked
        onToggleFadersLocked={() => {}}
        markerCount={2}
      />,
    );
    expect(bannerHtml).toContain('REC 00:12.4');
    expect(bannerHtml).toContain('Locked');
    expect(bannerHtml).toContain('⚑ 2');

    const dockHtml = renderToStaticMarkup(
      <MobileRecordingDock
        elapsedSec={8.2}
        isStopping={false}
        onMarkRiff={() => {}}
        onDiscard={() => {}}
        onStopAndSave={() => {}}
        onRetry={() => {}}
      />,
    );
    expect(dockHtml).toContain('Discard');
    expect(dockHtml).toContain('Stop');
    expect(dockHtml).toContain('Retry');
    expect(dockHtml).toContain('Mark');

    const libHtml = renderToStaticMarkup(
      <MobileRecordingsLibrary
        apiBaseUrl={null}
        syncStatus={{
          serverRunning: false,
          serverHost: null,
          serverPort: null,
          pairingPin: null,
          pairingUri: null,
          deviceName: 'iPhone',
          pairedClients: [],
          pairedHost: '192.168.1.42:47832',
          pairedDeviceName: 'Studio MacBook',
          isPaired: true,
          lastSyncIso: null,
          syncedTracksApiUrl: null,
          syncedSongCount: 2,
          autoSyncRecordings: true,
        }}
        onOpenSyncSheet={() => {}}
      />,
    );
    expect(libHtml).toContain('Studio MacBook');
    expect(libHtml).toContain('Auto-sync new takes on Wi-Fi');
    expect(libHtml).toContain('Song Takes');
    expect(libHtml).toContain('Rig Jams');
    expect(libHtml).toContain('Has DI');
  });
});
