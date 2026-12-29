import { describe, expect, it, vi } from 'vitest';
import { decodePcmWavToChannels } from './wavFastDecode';
import { WavDecodeWorkerPool, type MinimalDecodeWorker } from './wavDecodeWorkerPool';

function makeSimpleWav(value: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + 16);
  const view = new DataView(buf);
  const fourCc = (off: number, s: string) => {
    for (let i = 0; i < 4; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  fourCc(0, 'RIFF');
  view.setUint32(4, 52, true);
  fourCc(8, 'WAVE');
  fourCc(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 44_100, true);
  view.setUint32(28, 88_200, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  fourCc(36, 'data');
  view.setUint32(40, 16, true);
  for (let i = 0; i < 8; i += 1) {
    view.setInt16(44 + i * 2, value, true);
  }
  return buf;
}

class FakeDecodeWorker implements MinimalDecodeWorker {
  public static created = 0;
  public static terminated = 0;
  public static transferLists: Transferable[][] = [];
  public onmessage: MinimalDecodeWorker['onmessage'] = null;
  public onerror: MinimalDecodeWorker['onerror'] = null;
  private readonly crashOnPost: boolean;

  constructor(crashOnPost = false) {
    this.crashOnPost = crashOnPost;
    FakeDecodeWorker.created += 1;
  }

  postMessage(message: { id: number; buffer: ArrayBuffer; peakBars: number }, transfer?: Transferable[]): void {
    if (transfer) FakeDecodeWorker.transferLists.push(transfer);
    queueMicrotask(() => {
      if (this.crashOnPost) {
        this.onerror?.(new Event('error'));
        return;
      }
      const decoded = decodePcmWavToChannels(message.buffer, message.peakBars);
      const data = decoded
        ? {
            id: message.id,
            ok: true,
            sampleRate: decoded.sampleRate,
            channels: decoded.channels,
            peaks: decoded.peaks,
          }
        : { id: message.id, ok: false };
      this.onmessage?.({ data } as MessageEvent<never>);
    });
  }

  terminate(): void {
    FakeDecodeWorker.terminated += 1;
  }
}

describe('WavDecodeWorkerPool', () => {
  it('caps worker count at maxWorkers, transfers buffers zero-copy, and decodes all queued WAVs', async () => {
    FakeDecodeWorker.created = 0;
    FakeDecodeWorker.terminated = 0;
    FakeDecodeWorker.transferLists = [];

    const pool = new WavDecodeWorkerPool({
      maxWorkers: 2,
      idleTerminateMs: 0,
      workerFactory: () => new FakeDecodeWorker(),
    });

    const buffers = Array.from({ length: 6 }, (_, i) => makeSimpleWav((i + 1) * 4000));
    const results = await Promise.all(buffers.map((b) => pool.decode(b, 8)));

    expect(FakeDecodeWorker.created).toBe(2);
    expect(FakeDecodeWorker.transferLists).toHaveLength(6);
    expect(FakeDecodeWorker.transferLists[0]).toEqual([buffers[0]]);
    for (let i = 0; i < results.length; i += 1) {
      expect(results[i]?.sampleRate).toBe(44_100);
      expect(results[i]?.channels[0]![0]).toBeCloseTo(((i + 1) * 4000) / 32_768, 4);
    }

    pool.dispose();
    expect(FakeDecodeWorker.terminated).toBe(2);
  });

  it('rejects aborted tasks and recovers gracefully when a worker crashes', async () => {
    const controller = new AbortController();
    controller.abort();

    const pool = new WavDecodeWorkerPool({
      maxWorkers: 1,
      idleTerminateMs: 0,
      workerFactory: () => new FakeDecodeWorker(true),
    });

    await expect(pool.decode(makeSimpleWav(1000), 8, controller.signal)).rejects.toThrow();

    // Worker crash returns null rather than hanging, allowing main-thread fallback.
    const crashed = await pool.decode(makeSimpleWav(1000), 8);
    expect(crashed).toBeNull();
    expect(pool.activeWorkerCount).toBe(0);
    pool.dispose();
  });

  it('auto-terminates idle workers after the configured idle window', async () => {
    vi.useFakeTimers();
    FakeDecodeWorker.terminated = 0;
    try {
      const pool = new WavDecodeWorkerPool({
        maxWorkers: 2,
        idleTerminateMs: 500,
        workerFactory: () => new FakeDecodeWorker(),
      });
      await pool.decode(makeSimpleWav(8000), 4);
      expect(pool.activeWorkerCount).toBe(1);

      vi.advanceTimersByTime(500);
      expect(pool.activeWorkerCount).toBe(0);
      expect(FakeDecodeWorker.terminated).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
