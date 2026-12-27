import { describe, expect, it, vi } from 'vitest';
import { createDefaultPedalboard, type SavedRigPreset } from '../domain/pedalboard';
import { SongLiveRigController, type LiveRigEngineAdapter } from './liveSongRigController';
import type { NativeLiveRigSnapshot } from './nativeLiveRig';

function makePreset(id: string, name: string): SavedRigPreset {
  return {
    id,
    name,
    tagline: '',
    board: createDefaultPedalboard(),
    isFactory: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function createMockEngine() {
  let snapshot: NativeLiveRigSnapshot = {
    status: 'idle',
    rig: null,
    error: null,
    loadError: null,
    trimDb: 0,
    inputGateDb: -56,
    inputHumFilter: 'off',
    outputVolumePct: 100,
    osInputGain: null,
    inputChannel: 0,
    outputPair: 0,
    driver: null,
    inputDevice: null,
    outputDevice: null,
    bufferFrames: 128,
    heldPeak: 0,
    awaitingHeadphones: false,
    dspMetersEnabled: false,
  };
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());

  const start = vi.fn(async () => {
    snapshot = {
      ...snapshot,
      status: 'live',
      error: null,
      loadError: null,
      rig: {
        running: true,
        driverId: 'coreaudio',
        inputDevice: 'USB Interface',
        outputDevice: 'USB Interface',
        inputIsInterface: true,
        sampleRate: 48_000,
        bufferFrames: 128,
        latencyMs: 5.3,
        hardwareLatencyMs: 3.1,
        cushionMs: 1.5,
        resampleMs: 0.7,
        inputPeak: 0,
        inputChannel: 0,
        inputChannels: 2,
        inputChannelNames: ['Ch 1', 'Ch 2'],
        outputPair: 0,
        outputChannels: 2,
        outputChannelNames: ['Out 1', 'Out 2'],
        outputOpen: true,
        modelLoaded: true,
        modelSampleRate: 48_000,
        underruns: 0,
        unsupportedPedals: [],
      },
    };
    notify();
  });

  const syncBoard = vi.fn(async () => {
    notify();
  });

  const confirmHeadphones = vi.fn(() => {
    snapshot = { ...snapshot, awaitingHeadphones: false };
    notify();
  });

  const setOutputVolumePct = vi.fn((pct: number) => {
    snapshot = { ...snapshot, outputVolumePct: pct };
    notify();
  });

  const stop = vi.fn(async () => {
    snapshot = { ...snapshot, status: 'idle', rig: null, awaitingHeadphones: false };
    notify();
  });

  const adapter: LiveRigEngineAdapter = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    syncBoard,
    confirmHeadphones,
    setOutputVolumePct,
    stop,
  };

  return {
    adapter,
    start,
    syncBoard,
    confirmHeadphones,
    setOutputVolumePct,
    stop,
    setSnapshot(patch: Partial<NativeLiveRigSnapshot>) {
      snapshot = { ...snapshot, ...patch };
      notify();
    },
  };
}

describe('SongLiveRigController', () => {
  it('starts in Bypass mode by default', () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    expect(ctrl.getState().selectedRigId).toBeNull();
    expect(ctrl.getState().rigSnapshot.status).toBe('idle');
  });

  it('starts the native engine on first rig selection and hot-swaps via syncBoard on subsequent rigs', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    const rigA = makePreset('rig-a', '5150 Lead');
    const rigB = makePreset('rig-b', 'Twin Clean');

    const first = await ctrl.selectRig(rigA);
    expect(first).toBe('live');
    expect(mock.start).toHaveBeenCalledTimes(1);
    expect(mock.syncBoard).not.toHaveBeenCalled();
    expect(ctrl.getState().selectedRigId).toBe('rig-a');

    const second = await ctrl.selectRig(rigB);
    expect(second).toBe('live');
    expect(mock.start).toHaveBeenCalledTimes(1);
    expect(mock.syncBoard).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().selectedRigId).toBe('rig-b');
  });

  it('stops native DSP and clears selection when switching to Bypass', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    await ctrl.selectBypass();

    expect(ctrl.getState().selectedRigId).toBeNull();
    expect(mock.stop).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().rigSnapshot.status).toBe('idle');
  });

  it('reports awaiting-headphones and forwards confirmHeadphones', async () => {
    const mock = createMockEngine();
    mock.start.mockImplementationOnce(async () => {
      mock.setSnapshot({ status: 'live', awaitingHeadphones: true });
    });
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    const outcome = await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    expect(outcome).toBe('awaiting-headphones');

    ctrl.confirmHeadphones();
    expect(mock.confirmHeadphones).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().rigSnapshot.awaitingHeadphones).toBe(false);
  });

  it('reports error outcome when model load fails', async () => {
    const mock = createMockEngine();
    mock.start.mockImplementationOnce(async () => {
      mock.setSnapshot({ status: 'live', loadError: 'Missing custom .nam capture' });
    });
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    const outcome = await ctrl.selectRig(makePreset('rig-custom', 'Custom Tone'));
    expect(outcome).toBe('error');
  });

  it('returns web outcome without invoking native engine outside Tauri', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => false);

    const outcome = await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    expect(outcome).toBe('web');
    expect(ctrl.getState().selectedRigId).toBe('rig-a');
    expect(mock.start).not.toHaveBeenCalled();

    await ctrl.selectBypass();
    expect(ctrl.getState().selectedRigId).toBeNull();
    expect(mock.stop).not.toHaveBeenCalled();
  });

  it('releases live audio cleanly when stop() is called by Rig Builder handoff', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    await ctrl.stop();

    expect(ctrl.getState().selectedRigId).toBeNull();
    expect(mock.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores 8 Hz peak-meter updates when no UI-exposed rig field changes', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));

    const listener = vi.fn();
    ctrl.subscribe(listener);
    const prevState = ctrl.getState();

    // Simulate 8 Hz live peak updates while latency and status remain unchanged
    mock.setSnapshot({ heldPeak: 0.42 });
    mock.setSnapshot({ heldPeak: 0.88 });
    mock.setSnapshot({ heldPeak: 0.12 });

    expect(listener).not.toHaveBeenCalled();
    expect(ctrl.getState()).toBe(prevState);

    // Changing a UI-exposed field still notifies immediately
    mock.setSnapshot({ loadError: 'IR missing' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('coalesces concurrent selectRig and activateGlobalRig calls while start is still in flight', async () => {
    const mock = createMockEngine();
    let resolveStart!: () => void;
    mock.start.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = () => {
            mock.setSnapshot({ status: 'live' });
            resolve();
          };
        }),
    );

    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    const rigA = makePreset('rig-a', '5150 Lead');
    const rigB = makePreset('rig-b', 'British Crunch');

    // Simulates LiveRigPicker.selectRig + GlobalRigBridge.activateGlobalRig firing back-to-back
    // before the native engine microtask transitions status from 'idle' to 'connecting'.
    const firstPromise = ctrl.selectRig(rigA);
    const secondPromise = ctrl.activateGlobalRig(rigB.id, rigB.board);

    expect(mock.start).toHaveBeenCalledTimes(1);
    expect(mock.syncBoard).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().selectedRigId).toBe('rig-b');

    resolveStart();
    const [firstOutcome, secondOutcome] = await Promise.all([firstPromise, secondPromise]);
    expect(firstOutcome).toBe('live');
    expect(secondOutcome).toBe('live');
    expect(mock.start).toHaveBeenCalledTimes(1);
  });

  it('does not spam engine.start on board re-syncs while in error, but retries on rig switch or explicit retry', async () => {
    const mock = createMockEngine();
    mock.start.mockImplementationOnce(async () => {
      mock.setSnapshot({ status: 'error', error: 'No audio interface' });
    });

    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    const board = createDefaultPedalboard();

    const first = await ctrl.activateGlobalRig('british-ac10', board);
    expect(first).toBe('error');
    expect(ctrl.getState().selectedRigId).toBe('british-ac10');
    expect(mock.start).toHaveBeenCalledTimes(1);

    // Non-retry board sync for the same rig keeps the selection without spamming start
    const boardSync = await ctrl.activateGlobalRig('british-ac10', board, { retryIfError: false });
    expect(boardSync).toBe('error');
    expect(mock.start).toHaveBeenCalledTimes(1);

    // Explicit retry restarts the engine cleanly
    const retried = await ctrl.activateGlobalRig('british-ac10', board, { retryIfError: true });
    expect(retried).toBe('live');
    expect(mock.start).toHaveBeenCalledTimes(2);
  });

  it('makes selectBypass idempotent when already bypassed and idle', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);

    await ctrl.selectBypass();
    expect(mock.stop).not.toHaveBeenCalled();

    await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    await ctrl.selectBypass();
    await ctrl.selectBypass();
    expect(mock.stop).toHaveBeenCalledTimes(1);
  });

  it('returns bypassed when selectBypass cancels an in-flight start instead of reporting live', async () => {
    const mock = createMockEngine();
    let resolveStart!: () => void;
    mock.start.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    );

    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    const pendingSelect = ctrl.selectRig(makePreset('rig-a', '5150 Lead'));

    await ctrl.selectBypass();
    resolveStart();

    const outcome = await pendingSelect;
    expect(outcome).toBe('bypassed');
    expect(ctrl.getState().selectedRigId).toBeNull();
    expect(ctrl.getState().rigSnapshot.status).toBe('idle');
  });

  it('publishes live outputVolumePct updates and forwards setOutputVolumePct to the engine', async () => {
    const mock = createMockEngine();
    const ctrl = new SongLiveRigController(mock.adapter, () => true);
    const listener = vi.fn();
    ctrl.subscribe(listener);

    await ctrl.selectRig(makePreset('rig-a', '5150 Lead'));
    listener.mockClear();

    ctrl.setOutputVolumePct(45);
    expect(mock.setOutputVolumePct).toHaveBeenCalledWith(45);
    expect(ctrl.getState().rigSnapshot.outputVolumePct).toBe(45);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
