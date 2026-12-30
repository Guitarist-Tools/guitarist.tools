import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addPedalToBoard,
  createDefaultPedalboard,
  createPedalInstance,
  togglePedalBypass,
  updateNamPedalProfile,
  updatePedalParam,
} from '../domain/pedalboard';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('./namLibraryDb', () => ({
  loadNamModelJson: vi.fn(async (id: string) => ({ id, json: '{"mock":true}' })),
  loadCabinetIrBytes: vi.fn(async () => null),
}));

import {
  buildPedalSpecs,
  buildRigParams,
  getDefaultLiveVolume,
  NativeLiveRig,
  type NativeRigStatus,
  normalizeBufferFrames,
  peakToMeter,
} from './nativeLiveRig';

describe('buildRigParams', () => {
  it('copies the amp settings and clamps trim and input gate', () => {
    const board = createDefaultPedalboard();
    board.nam = { ...board.nam, inputDb: 2, outputDb: -3, bass: 70, eqEnabled: true, cabEnabled: false };
    const params = buildRigParams(board, 30, -45);
    expect(params).toMatchObject({
      trimDb: 12,
      inputGateDb: -45,
      namEnabled: board.nam.enabled,
      inputDb: 2,
      outputDb: -3,
      bass: 70,
      eqEnabled: true,
      cabEnabled: false,
      volume: 0.85,
    });
    expect(buildRigParams(board, 0).inputGateDb).toBe(-56);
    expect(buildRigParams(board, 0, -150).inputGateDb).toBe(-90);
    expect(buildRigParams(board, 0, -5).inputGateDb).toBe(-20);
    expect(getDefaultLiveVolume(false)).toBe(0.85);
    expect(getDefaultLiveVolume(true)).toBe(1.0);
    expect(buildRigParams(board, 0, -56, 'off', 0).volume).toBe(0);
    expect(buildRigParams(board, 0, -56, 'off', 50).volume).toBeCloseTo(0.85 * 0.25, 6);
    expect(buildRigParams(board, 0, -56, 'off', 100).volume).toBeCloseTo(0.85, 6);
  });
});

describe('buildPedalSpecs', () => {
  const board = () => ({
    ...createDefaultPedalboard(),
    pedals: [
      createPedalInstance('ts808', { id: 'a', position: 'pre', params: { drive: 40 } }),
      createPedalInstance('chorus', { id: 'b', position: 'post', enabled: false }),
      createPedalInstance('reverb', { id: 'c', position: 'post', params: { mix: 30 } }),
    ],
  });

  it('sends only enabled pedals, in order, with their position, params, and voicing', () => {
    expect(buildPedalSpecs(board())).toEqual([
      { type: 'ts808', position: 'pre', params: expect.objectContaining({ drive: 40 }), voicing: 'guitar' },
      { type: 'reverb', position: 'post', params: expect.objectContaining({ mix: 30 }), voicing: 'guitar' },
    ]);

    const bassBoard = { ...board(), voicing: 'bass' as const };
    expect(buildRigParams(bassBoard, 0).voicing).toBe('bass');
    expect(buildPedalSpecs(bassBoard)[0]?.voicing).toBe('bass');
  });

  it('copies params so later UI edits do not mutate a sent spec', () => {
    const b = board();
    const specs = buildPedalSpecs(b);
    b.pedals[0]!.params.drive = 99;
    expect(specs[0]?.params.drive).toBe(40);
  });
});

describe('peakToMeter', () => {
  it('maps -60…0 dBFS onto 0…1', () => {
    expect(peakToMeter(0)).toBe(0);
    expect(peakToMeter(1)).toBe(1);
    expect(peakToMeter(2)).toBe(1);
    expect(peakToMeter(0.001)).toBeCloseTo(0, 5);
    expect(peakToMeter(10 ** (-30 / 20))).toBeCloseTo(0.5, 5);
  });
});

describe('normalizeBufferFrames', () => {
  it('keeps the offered sizes (including 512 and 1024) and falls back for unknown values', () => {
    for (const n of [8, 16, 32, 64, 128, 256, 512, 1024]) expect(normalizeBufferFrames(n)).toBe(n);
    expect(normalizeBufferFrames(100, 64)).toBe(64);
    expect(normalizeBufferFrames(Number.NaN, 256)).toBe(256);
    expect(normalizeBufferFrames(2048, 64)).toBe(64);
  });
});

describe('iOS low-latency buffer migration', () => {
  it('exports 32 frames as the default buffer target for iOS RemoteIO', async () => {
    const { getDefaultNativeBufferFrames, IOS_DEFAULT_NATIVE_BUFFER_FRAMES } = await import(
      './nativeBufferDefaults'
    );
    expect(IOS_DEFAULT_NATIVE_BUFFER_FRAMES).toBe(32);
    expect(
      getDefaultNativeBufferFrames('iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)'),
    ).toBe(32);
  });
});

describe('NativeLiveRig live output volume persistence and IPC', () => {
  afterEach(() => {
    invokeMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('persists gt_live_rig_output_volume_pct, hydrates it, and pushes tapered volume via live_rig_set_params when live', async () => {
    const store = new Map<string, string>();
    invokeMock.mockResolvedValue(undefined);
    const storageMock = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    vi.stubGlobal('localStorage', storageMock);
    vi.stubGlobal('window', { localStorage: storageMock });

    const rig = new NativeLiveRig();
    const internal = rig as unknown as {
      board: ReturnType<typeof createDefaultPedalboard> | null;
      snapshot: { status: string; outputVolumePct: number };
    };
    internal.board = createDefaultPedalboard();
    internal.snapshot = { ...internal.snapshot, status: 'live' };

    rig.setOutputVolumePct(50);

    expect(rig.getSnapshot().outputVolumePct).toBe(50);
    expect(store.get('gt_live_rig_output_volume_pct')).toBe('50');
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'live_rig_set_params',
        expect.objectContaining({
          params: expect.objectContaining({
            volume: expect.closeTo(0.85 * 0.25, 6),
          }),
        }),
      );
    });

    const hydrated = new NativeLiveRig();
    expect(hydrated.getSnapshot().outputVolumePct).toBe(50);
  });
});

function makeMockRigStatus(overrides: Partial<NativeRigStatus> = {}): NativeRigStatus {
  return {
    running: true,
    driverId: 'native',
    inputDevice: 'Scarlett 2i2',
    outputDevice: 'Scarlett 2i2',
    inputIsInterface: true,
    sampleRate: 48_000,
    bufferFrames: 64,
    latencyMs: 4.5,
    hardwareLatencyMs: 3.0,
    cushionMs: 1.5,
    resampleMs: 0,
    inputPeak: 0,
    inputChannel: 0,
    inputChannels: 2,
    inputChannelNames: ['Ch 1', 'Ch 2'],
    outputPair: 0,
    outputChannels: 2,
    outputChannelNames: ['Out 1', 'Out 2'],
    outputOpen: false,
    modelLoaded: false,
    modelSampleRate: null,
    underruns: 0,
    unsupportedPedals: [],
    ...overrides,
  };
}

describe('NativeLiveRig hot-swap headphone safety gate (AUD-003)', () => {
  afterEach(() => {
    invokeMock.mockReset();
    vi.unstubAllGlobals();
  });

  function stubBrowserStorageWindow() {
    const store = new Map<string, string>();
    const storageMock = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    vi.stubGlobal('localStorage', storageMock);
    vi.stubGlobal('window', {
      localStorage: storageMock,
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  }

  it('closes output and sets awaitingHeadphones when hot-switching from interface to mic without prior mic authorization', async () => {
    stubBrowserStorageWindow();

    let nextInputIsInterface = true;
    invokeMock.mockImplementation(async (cmd: string, args?: { config?: { inputDevice?: string | null } }) => {
      if (cmd === 'live_rig_start') {
        const inputDevice = args?.config?.inputDevice ?? (nextInputIsInterface ? 'Scarlett 2i2' : 'MacBook Pro Microphone');
        return makeMockRigStatus({
          inputDevice,
          outputDevice: nextInputIsInterface ? 'Scarlett 2i2' : 'MacBook Pro Speakers',
          inputIsInterface: nextInputIsInterface,
        });
      }
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    const dryBoard = {
      ...baseBoard,
      nam: { ...baseBoard.nam, enabled: false, cabEnabled: false },
    };

    await rig.start(dryBoard);
    expect(rig.getSnapshot().status).toBe('live');
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('live_rig_set_output_open', { open: true });

    invokeMock.mockClear();
    nextInputIsInterface = false;
    await rig.setInputDevice('MacBook Pro Microphone');

    expect(invokeMock).toHaveBeenCalledWith('live_rig_set_output_open', { open: false });
    expect(invokeMock).not.toHaveBeenCalledWith('live_rig_set_output_open', { open: true });
    expect(rig.getSnapshot().awaitingHeadphones).toBe(true);
    expect(rig.getSnapshot().rig?.inputIsInterface).toBe(false);

    await rig.stop();
  });

  it('keeps output open when hot-switching from interface to mic after confirmHeadphones()', async () => {
    stubBrowserStorageWindow();

    let nextInputIsInterface = true;
    invokeMock.mockImplementation(async (cmd: string, args?: { config?: { inputDevice?: string | null } }) => {
      if (cmd === 'live_rig_start') {
        const inputDevice = args?.config?.inputDevice ?? 'Scarlett 2i2';
        return makeMockRigStatus({
          inputDevice,
          inputIsInterface: nextInputIsInterface,
        });
      }
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    const dryBoard = {
      ...baseBoard,
      nam: { ...baseBoard.nam, enabled: false, cabEnabled: false },
    };

    await rig.start(dryBoard);
    rig.confirmHeadphones();
    invokeMock.mockClear();

    nextInputIsInterface = false;
    await rig.setInputDevice('MacBook Pro Microphone');

    expect(invokeMock).toHaveBeenCalledWith('live_rig_set_output_open', { open: true });
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);

    await rig.stop();
  });

  it('reopens output when hot-switching from an unconfirmed mic back to a safe USB interface', async () => {
    stubBrowserStorageWindow();

    let nextInputIsInterface = false;
    invokeMock.mockImplementation(async (cmd: string, args?: { config?: { inputDevice?: string | null } }) => {
      if (cmd === 'live_rig_start') {
        const inputDevice =
          args?.config?.inputDevice ?? (nextInputIsInterface ? 'Scarlett 2i2' : 'MacBook Pro Microphone');
        return makeMockRigStatus({
          inputDevice,
          outputDevice: nextInputIsInterface ? 'Scarlett 2i2' : 'MacBook Pro Speakers',
          inputIsInterface: nextInputIsInterface,
        });
      }
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    const dryBoard = {
      ...baseBoard,
      nam: { ...baseBoard.nam, enabled: false, cabEnabled: false },
    };

    await rig.start(dryBoard);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(true);
    invokeMock.mockClear();

    nextInputIsInterface = true;
    await rig.setInputDevice('Scarlett 2i2');

    expect(invokeMock).toHaveBeenCalledWith('live_rig_set_output_open', { open: true });
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);

    await rig.stop();
  });

  it('clears micOutputAllowed on stop() so a subsequent mic start re-prompts for headphones', async () => {
    stubBrowserStorageWindow();

    invokeMock.mockImplementation(async (cmd: string, args?: { config?: { inputDevice?: string | null } }) => {
      if (cmd === 'live_rig_start') {
        return makeMockRigStatus({
          inputDevice: args?.config?.inputDevice ?? 'MacBook Pro Microphone',
          outputDevice: 'MacBook Pro Speakers',
          inputIsInterface: false,
        });
      }
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    const dryBoard = {
      ...baseBoard,
      nam: { ...baseBoard.nam, enabled: false, cabEnabled: false },
    };

    await rig.start(dryBoard);
    rig.confirmHeadphones();
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);

    await rig.stop();
    invokeMock.mockClear();

    await rig.start(dryBoard);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(true);
    expect(invokeMock).not.toHaveBeenCalledWith('live_rig_set_output_open', { open: true });

    await rig.stop();
  });

  it('persists dontShowAgain across stop/start cycles until resetAllDismissedWarnings() is called', async () => {
    stubBrowserStorageWindow();
    const {
      hasDismissedWarnings,
      resetAllDismissedWarnings,
    } = await import('./dismissedWarnings');

    invokeMock.mockImplementation(async (cmd: string, args?: { config?: { inputDevice?: string | null } }) => {
      if (cmd === 'live_rig_start') {
        return makeMockRigStatus({
          inputDevice: args?.config?.inputDevice ?? 'MacBook Pro Microphone',
          outputDevice: 'MacBook Pro Speakers',
          inputIsInterface: false,
        });
      }
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    const dryBoard = {
      ...baseBoard,
      nam: { ...baseBoard.nam, enabled: false, cabEnabled: false },
    };

    expect(hasDismissedWarnings()).toBe(false);
    await rig.start(dryBoard);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(true);

    rig.confirmHeadphones({ dontShowAgain: true });
    expect(hasDismissedWarnings()).toBe(true);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);

    await rig.stop();
    invokeMock.mockClear();

    // Subsequent start skips awaitingHeadphones and opens output immediately
    await rig.start(dryBoard);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('live_rig_set_output_open', { open: true });
    await rig.stop();

    // Resetting warnings in Settings restores the safety guard
    resetAllDismissedWarnings();
    expect(hasDismissedWarnings()).toBe(false);
    invokeMock.mockClear();

    await rig.start(dryBoard);
    expect(rig.getSnapshot().awaitingHeadphones).toBe(true);
    expect(invokeMock).not.toHaveBeenCalledWith('live_rig_set_output_open', { open: true });
    await rig.stop();
  });
});

describe('NativeLiveRig hidden-tab polling pause & meter/snapshot decoupling (AUD-020)', () => {
  afterEach(() => {
    vi.useRealTimers();
    invokeMock.mockReset();
    vi.unstubAllGlobals();
  });

  async function flushAsyncPolls() {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
  }

  function stubVisibilityAndTimers() {
    const store = new Map<string, string>();
    const storageMock = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
    };
    const docListeners = new Map<string, Set<() => void>>();
    const docMock = {
      hidden: false,
      addEventListener: vi.fn((type: string, fn: () => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      }),
      dispatchVisibilityChange(hidden: boolean) {
        docMock.hidden = hidden;
        for (const fn of Array.from(docListeners.get('visibilitychange') ?? [])) fn();
      },
      listenerCount(type: string) {
        return docListeners.get(type)?.size ?? 0;
      },
    };
    vi.stubGlobal('localStorage', storageMock);
    vi.stubGlobal('document', docMock);
    vi.stubGlobal('window', {
      localStorage: storageMock,
      setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
      clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
      setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    });
    return docMock;
  }

  it('pauses live_rig_status polling when document.hidden is true, polls immediately and resumes on visibilitychange, and cleans up on stop()', async () => {
    vi.useFakeTimers();
    const docMock = stubVisibilityAndTimers();
    let pollStatus = makeMockRigStatus({ inputPeak: 0.1 });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'live_rig_start') return makeMockRigStatus({ inputPeak: 0 });
      if (cmd === 'live_rig_status') return pollStatus;
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    await rig.start({ ...baseBoard, nam: { ...baseBoard.nam, enabled: false, cabEnabled: false } });
    expect(docMock.listenerCount('visibilitychange')).toBe(1);

    const statusCalls = () => invokeMock.mock.calls.filter(([c]) => c === 'live_rig_status').length;
    expect(statusCalls()).toBe(0);

    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(statusCalls()).toBe(1);

    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(statusCalls()).toBe(2);

    // Tab goes hidden -> polling pauses completely
    docMock.dispatchVisibilityChange(true);
    const countWhenHidden = statusCalls();
    await vi.advanceTimersByTimeAsync(625);
    await flushAsyncPolls();
    expect(statusCalls()).toBe(countWhenHidden);

    // Tab becomes visible again -> immediate poll + resumed 125ms interval
    pollStatus = makeMockRigStatus({ inputPeak: 0.35 });
    docMock.dispatchVisibilityChange(false);
    await flushAsyncPolls();
    expect(statusCalls()).toBe(countWhenHidden + 1);
    expect(rig.getLiveInputPeak()).toBe(0.35);

    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(statusCalls()).toBe(countWhenHidden + 3);

    await rig.stop();
    expect(docMock.listenerCount('visibilitychange')).toBe(0);
  });

  it('emits meter-only poll updates via subscribeMeter without notifying full subscribe snapshot listeners, while non-peak changes still update snapshot', async () => {
    vi.useFakeTimers();
    stubVisibilityAndTimers();
    let pollStatus = makeMockRigStatus({ inputPeak: 0.2 });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'live_rig_start') return makeMockRigStatus({ inputPeak: 0 });
      if (cmd === 'live_rig_status') return pollStatus;
      return undefined;
    });

    const rig = new NativeLiveRig();
    const baseBoard = createDefaultPedalboard();
    await rig.start({ ...baseBoard, nam: { ...baseBoard.nam, enabled: false, cabEnabled: false } });

    const snapListener = vi.fn();
    const meterListener = vi.fn();
    const unsubSnap = rig.subscribe(snapListener);
    const unsubMeter = rig.subscribeMeter(meterListener);

    // Meter-only ticks within normal playing range (0.2 -> 0.3, both 'ok') notify meterListener but NOT snapListener
    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(meterListener).toHaveBeenCalledWith(0.2);
    expect(snapListener).not.toHaveBeenCalled();

    pollStatus = makeMockRigStatus({ inputPeak: 0.3 });
    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(meterListener).toHaveBeenCalledWith(0.3);
    expect(snapListener).not.toHaveBeenCalled();

    // Non-peak status field change (underruns: 1, latencyMs: 6.2) notifies snapListener
    pollStatus = makeMockRigStatus({ inputPeak: 0.3, underruns: 1, latencyMs: 6.2 });
    await vi.advanceTimersByTimeAsync(125);
    await flushAsyncPolls();
    expect(snapListener).toHaveBeenCalledTimes(1);
    expect(rig.getSnapshot().rig?.underruns).toBe(1);
    expect(rig.getSnapshot().rig?.latencyMs).toBe(6.2);

    unsubSnap();
    unsubMeter();
    await rig.stop();
  });

  it('stops prior meter-only polling and cleans up visibilitychange listener when start() fails', async () => {
    vi.useFakeTimers();
    const docMock = stubVisibilityAndTimers();
    let failStart = false;

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'live_rig_start') {
        if (failStart) throw new Error('Audio device busy');
        return makeMockRigStatus({ inputPeak: 0.15 });
      }
      if (cmd === 'live_rig_status') return makeMockRigStatus({ inputPeak: 0.2 });
      return undefined;
    });

    const rig = new NativeLiveRig();
    await rig.startMeterOnly();
    expect(docMock.listenerCount('visibilitychange')).toBe(1);

    failStart = true;
    const baseBoard = createDefaultPedalboard();
    await rig.start({ ...baseBoard, nam: { ...baseBoard.nam, enabled: false, cabEnabled: false } });

    expect(rig.getSnapshot().status).toBe('error');
    expect(docMock.listenerCount('visibilitychange')).toBe(0);

    const statusCallsBefore = invokeMock.mock.calls.filter(([c]) => c === 'live_rig_status').length;
    await vi.advanceTimersByTimeAsync(500);
    await flushAsyncPolls();
    const statusCallsAfter = invokeMock.mock.calls.filter(([c]) => c === 'live_rig_status').length;
    expect(statusCallsAfter).toBe(statusCallsBefore);
  });

  it('buildPedalSpecs emits slotId, gains, and normalize for enabled assigned NAM pedals only', () => {
    let board = createDefaultPedalboard();
    board = addPedalToBoard(board, 'nam', 'pre');
    const activeId = board.pedals.at(-1)!.id;
    board = updateNamPedalProfile(board, activeId, {
      profileId: 'nam-ac10',
      profileName: 'AC10',
      normalize: false,
    });
    board = updatePedalParam(board, activeId, 'inputDb', 4);
    board = updatePedalParam(board, activeId, 'outputDb', -1.5);

    board = addPedalToBoard(board, 'nam', 'post');
    const unassignedId = board.pedals.at(-1)!.id;
    expect(unassignedId).toBeTruthy();

    board = addPedalToBoard(board, 'nam', 'pre');
    const bypassedId = board.pedals.at(-1)!.id;
    board = updateNamPedalProfile(board, bypassedId, { profileId: 'nam-dumble', profileName: 'Dumble' });
    board = togglePedalBypass(board, bypassedId);

    const slotMap = new Map<string, number>([
      [activeId, 7],
      [bypassedId, 8],
    ]);
    const specs = buildPedalSpecs(board, (id) => slotMap.get(id) ?? 0);
    const namSpecs = specs.filter((s) => s.type === 'nam');
    expect(namSpecs).toEqual([
      {
        type: 'nam',
        position: 'pre',
        params: { slotId: 7, inputDb: 4, outputDb: -1.5, normalize: 0, meterSlot: 3 },
        voicing: 'guitar',
      },
    ]);
    // Enabled pedals receive sequential meterSlot IDs starting at 2
    expect(specs.map((s) => s.params.meterSlot)).toEqual([2, 3]);
  });

  it('unloads stale NAM pedal slots from Rust after stop/start restart', async () => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'live_rig_start') return makeMockRigStatus({ inputPeak: 0.05 });
      if (cmd === 'live_rig_status') return makeMockRigStatus({ inputPeak: 0.05 });
      return undefined;
    });

    const rig = new NativeLiveRig();
    let boardWithNam = createDefaultPedalboard();
    boardWithNam.nam = { ...boardWithNam.nam, enabled: false, cabEnabled: false };
    boardWithNam = addPedalToBoard(boardWithNam, 'nam', 'pre');
    const namPedalId = boardWithNam.pedals.at(-1)!.id;
    boardWithNam = updateNamPedalProfile(boardWithNam, namPedalId, {
      profileId: 'bundled-5150',
      profileName: '5150',
    });

    await rig.start(boardWithNam);
    await rig.syncBoard(boardWithNam);
    const loadCalls = invokeMock.mock.calls.filter(
      ([c, args]) => c === 'live_rig_load_nam_slot' && (args as { modelJson: string | null }).modelJson !== null,
    );
    expect(loadCalls.length).toBe(1);
    const loadedSlotId = (loadCalls[0]![1] as { slotId: number }).slotId;

    await rig.stop();
    const cleanBoard = createDefaultPedalboard();
    cleanBoard.nam = { ...cleanBoard.nam, enabled: false, cabEnabled: false };
    await rig.start(cleanBoard);
    await rig.syncBoard(cleanBoard);

    const unloadCalls = invokeMock.mock.calls.filter(
      ([c, args]) =>
        c === 'live_rig_load_nam_slot' &&
        (args as { slotId: number; modelJson: string | null }).slotId === loadedSlotId &&
        (args as { modelJson: string | null }).modelJson === null,
    );
    expect(unloadCalls.length).toBe(1);
  });
});
