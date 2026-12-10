import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { startNativeAudioEngine, stopNativeAudioEngine } from './nativeRhythmBridge';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const config = {
  inputDevice: null,
  outputDevice: null,
  bufferFrames: 128,
  channelMode: 'auto',
  bpm: 120,
  threshold: 0.014,
  soundType: 'woodblock',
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
