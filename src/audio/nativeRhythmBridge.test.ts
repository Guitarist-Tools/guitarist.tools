import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  clampMonitorGain,
  loadNativeAudioPrefs,
  startNativeAudioEngine,
  stopNativeAudioEngine,
  updateNativeAudioParams,
} from './nativeRhythmBridge';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const config = {
  inputDevice: null,
  outputDevice: null,
  bufferFrames: 128,
  channelMode: 'auto',
  bpm: 120,
  threshold: 0.014,
  soundType: 'woodblock' as const,
  fineTrimMs: 0,
};

it.each(['succeeds', 'fails'])('finishes tuner teardown before the next start when the pending start %s', async (outcome) => {
  let finishStart!: () => void;
  const pendingStart = new Promise<void>((resolve, reject) => {
    finishStart = outcome === 'succeeds' ? resolve : () => reject(new Error('Device disconnected'));
  });
  const mockInvoke = vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  mockInvoke.mockImplementationOnce(() => pendingStart);

  const first = startNativeAudioEngine(config);
  const stop = stopNativeAudioEngine();
  const next = startNativeAudioEngine(config);
  await vi.waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
  finishStart();

  if (outcome === 'fails') await expect(first).rejects.toThrow('Device disconnected');
  await Promise.all([stop, next]);
  expect(mockInvoke.mock.calls.map(([name]) => name)).toEqual([
    'start_audio_engine', 'stop_audio_engine', 'start_audio_engine',
  ]);
});

it('forwards both click voices on start and live updates without restarting', async () => {
  const mockInvoke = vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  const split = { ...config, soundType: 'clave-low', accentSound: 'clave-african' } as const;
  await startNativeAudioEngine(split);
  const linked = { soundType: 'clave-low', accentSound: 'clave-low' } as const;
  await updateNativeAudioParams(linked);
  expect(mockInvoke.mock.calls).toEqual([
    ['start_audio_engine', { config: split }],
    ['update_audio_params', { patch: linked }],
  ]);
});

it('defaults guitar headphone monitoring to off at unity gain and clamps monitor gain cleanly', () => {
  const defaults = loadNativeAudioPrefs();
  expect(defaults.monitorEnabled).toBe(false);
  expect(defaults.monitorGain).toBe(1);

  expect(clampMonitorGain(-0.5)).toBe(0);
  expect(clampMonitorGain(1.256)).toBe(1.26);
  expect(clampMonitorGain(5)).toBe(2);
  expect(clampMonitorGain(Number.NaN)).toBe(1);
});
