/// <reference lib="webworker" />
import { decodePcmWavToChannels } from './wavFastDecode';

interface WavDecodeWorkerRequest {
  readonly id: number;
  readonly buffer: ArrayBuffer;
  readonly peakBars: number;
}

interface WavDecodeWorkerSuccess {
  readonly id: number;
  readonly ok: true;
  readonly sampleRate: number;
  readonly channels: readonly Float32Array<ArrayBuffer>[];
  readonly peaks: Float32Array<ArrayBuffer>;
}

interface WavDecodeWorkerFallback {
  readonly id: number;
  readonly ok: false;
  readonly error?: string;
}

type WavDecodeWorkerResponse = WavDecodeWorkerSuccess | WavDecodeWorkerFallback;

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<WavDecodeWorkerRequest>) => {
  const { id, buffer, peakBars } = event.data;
  try {
    const decoded = decodePcmWavToChannels(buffer, peakBars);
    if (!decoded) {
      const response: WavDecodeWorkerResponse = { id, ok: false };
      workerScope.postMessage(response);
      return;
    }
    const transferables: Transferable[] = [
      ...decoded.channels.map((ch) => ch.buffer),
      decoded.peaks.buffer,
    ];
    const response: WavDecodeWorkerResponse = {
      id,
      ok: true,
      sampleRate: decoded.sampleRate,
      channels: decoded.channels,
      peaks: decoded.peaks,
    };
    workerScope.postMessage(response, transferables);
  } catch (err: unknown) {
    const response: WavDecodeWorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    workerScope.postMessage(response);
  }
};
