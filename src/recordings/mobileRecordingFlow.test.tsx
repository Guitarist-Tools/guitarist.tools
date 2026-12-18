import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MobileRecordingBanner,
  MobileRecordingDock,
} from '../components/recordings/MobileRecordingDock';
import { MobileRecordingsLibrary } from '../components/recordings/MobileRecordingsLibrary';
import {
  commitTakeTitleDraft,
  pauseAudioAndSelectTake,
  type TitleCommitInFlight,
} from '../components/recordings/takeReviewHelpers';
import { createDefaultSavedRigs } from '../domain/pedalboard';
import {
  SONG_RIG_HEADPHONES_GUARD_MESSAGE,
  ensureSongRigArmedForRecording,
} from './songRigGuard';
import { useMobileRecorder, type UseMobileRecorderReturn } from './useMobileRecorder';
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

  describe('Batch 4 recorder & review guards', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    function countInHarness() {
      vi.useFakeTimers();
      vi.stubGlobal('window', globalThis);
      const onRecordingStarted = vi.fn();
      let hook!: UseMobileRecorderReturn;
      function HookHarness() {
        hook = useMobileRecorder({ onRecordingStarted });
        return null;
      }
      renderToStaticMarkup(<HookHarness />);
      return { hook, onRecordingStarted };
    }

    it('preserves beatsPerBar = 3 across retryRecording count-in cycles', async () => {
      const { hook, onRecordingStarted } = countInHarness();
      await hook.startRecording({ source: 'rig_jam', captureMode: 'rig_di', bpm: 120 }, 1, 3);
      await vi.advanceTimersByTimeAsync(750);
      await hook.retryRecording();
      await vi.advanceTimersByTimeAsync(1499);
      expect(onRecordingStarted).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onRecordingStarted).toHaveBeenCalledTimes(1);
      await hook.discardRecording();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
      { bpm: 300.5, bars: 2, beats: 7 },
      { bpm: 32.5, bars: 1, beats: 1 },
      { bpm: 126.25, bars: 2, beats: 13 },
    ])('counts $bars × $beats written pulses at $bpm BPM without rounding each tick', async ({ bpm, bars, beats }) => {
      const { hook, onRecordingStarted } = countInHarness();
      await hook.startRecording({ source: 'song_take', captureMode: 'rig_mix', bpm }, bars, beats);
      const duration = Math.ceil(bars * beats * 60_000 / bpm);
      await vi.advanceTimersByTimeAsync(duration - 1);
      expect(onRecordingStarted).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onRecordingStarted).toHaveBeenCalledTimes(1);
      await hook.discardRecording();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels a pending song count-in before the next take', async () => {
      const { hook, onRecordingStarted } = countInHarness();
      await hook.startRecording({ source: 'song_take', captureMode: 'rig_mix', bpm: 240 }, 1, 7);
      await vi.advanceTimersByTimeAsync(500);
      await hook.discardRecording();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(2000);
      expect(onRecordingStarted).not.toHaveBeenCalled();
    });

    it('enforces headphones / interface safety guard in ensureSongRigArmedForRecording', async () => {
      const savedRig = createDefaultSavedRigs()[0]!;
      const requireHeadphones = vi.fn();

      // Case 1: arming live rig returns 'awaiting-headphones'
      await expect(
        ensureSongRigArmedForRecording(
          {
            isNativeAvailable: true,
            isLive: false,
            awaitingHeadphones: false,
            activeRig: savedRig,
            selectRig: async () => 'awaiting-headphones',
            onRequireHeadphones: requireHeadphones,
          },
          [savedRig],
          savedRig.id,
        ),
      ).rejects.toThrow(SONG_RIG_HEADPHONES_GUARD_MESSAGE);
      expect(requireHeadphones).toHaveBeenCalledTimes(1);

      // Case 2: already live but engine snapshot reports awaitingHeadphones
      await expect(
        ensureSongRigArmedForRecording(
          {
            isNativeAvailable: true,
            isLive: true,
            awaitingHeadphones: false,
            activeRig: savedRig,
            selectRig: async () => 'live',
            getEngineSnapshot: () => ({ awaitingHeadphones: true, error: null, loadError: null }),
            onRequireHeadphones: requireHeadphones,
          },
          [savedRig],
          savedRig.id,
        ),
      ).rejects.toThrow(SONG_RIG_HEADPHONES_GUARD_MESSAGE);
      expect(requireHeadphones).toHaveBeenCalledTimes(2);

      // Case 3: safe USB / confirmed headphones path arms cleanly
      await expect(
        ensureSongRigArmedForRecording(
          {
            isNativeAvailable: true,
            isLive: false,
            awaitingHeadphones: false,
            activeRig: savedRig,
            selectRig: async () => 'live',
            getEngineSnapshot: () => ({ awaitingHeadphones: false, error: null, loadError: null }),
            onRequireHeadphones: requireHeadphones,
          },
          [savedRig],
          savedRig.id,
        ),
      ).resolves.toBeUndefined();
      expect(requireHeadphones).toHaveBeenCalledTimes(2);
    });

    it('pauses inline preview audio before opening take review from .miniWaveBtn path', async () => {
      const id = await startMobileRecording({
        source: 'song_take',
        captureMode: 'rig_mix',
        songId: 's1',
        songTitle: 'Song One',
      });
      const take = await stopMobileRecording([]);
      expect(take.id).toBe(id);

      const events: string[] = [];
      let selectedId: string | null = null;
      const fakeAudio = {
        pause: vi.fn(() => {
          events.push('pause');
        }),
      };

      pauseAudioAndSelectTake(
        fakeAudio,
        () => events.push('clearPlaying'),
        (next) => {
          events.push(`select:${next.id}`);
          selectedId = next.id;
        },
        take,
      );

      expect(fakeAudio.pause).toHaveBeenCalledTimes(1);
      expect(events).toEqual(['pause', 'clearPlaying', `select:${take.id}`]);
      expect(selectedId).toBe(take.id);
    });

    it('commits take title draft on Enter/close and deduplicates overlapping saves', async () => {
      await startMobileRecording({ source: 'rig_jam', captureMode: 'rig_di', rigName: 'AC30' });
      const take = await stopMobileRecording([]);
      const inFlightRef: { current: TitleCommitInFlight | null } = { current: null };
      const updateSpy = vi.fn(updateMobileRecording);
      const updatedSpy = vi.fn();

      // Overlapping commit from Enter + Blur / Close with identical trimmed draft issues ONE save
      const p1 = commitTakeTitleDraft({
        draftValue: '  Acoustic Chorus Final  ',
        take,
        inFlightRef,
        updateTake: updateSpy,
        onUpdated: updatedSpy,
      });
      const p2 = commitTakeTitleDraft({
        draftValue: 'Acoustic Chorus Final',
        take,
        inFlightRef,
        updateTake: updateSpy,
        onUpdated: updatedSpy,
      });

      const [res1, res2] = await Promise.all([p1, p2]);
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(res1?.title).toBe('Acoustic Chorus Final');
      expect(res2).toBeNull();
      expect(updatedSpy).toHaveBeenCalledTimes(1);
      expect(inFlightRef.current).toBeNull();

      // Unchanged or blank title does not invoke updateTake
      expect(
        await commitTakeTitleDraft({
          draftValue: '   ',
          take: res1!,
          inFlightRef,
          updateTake: updateSpy,
        }),
      ).toBeNull();
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
  });
});
