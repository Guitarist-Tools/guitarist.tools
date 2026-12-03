import namWorkletUrl from './namWorklet.ts?worker&url';
import namWasmUrl from '@opendaw/nam-wasm/nam.wasm?url';
import type { NamConfig } from '../domain/pedalboard';
import { loadNamModelJson } from './namLibraryDb';

const moduleLoadPromises = new WeakMap<AudioContext, Promise<void>>();
let cachedWasmBytesPromise: Promise<ArrayBuffer> | null = null;

function ensureNamWorkletModule(ctx: AudioContext): Promise<void> {
  const existing = moduleLoadPromises.get(ctx);
  if (existing) return existing;

  const loadPromise = ctx.audioWorklet.addModule(namWorkletUrl).catch((err) => {
    moduleLoadPromises.delete(ctx);
    throw err;
  });
  moduleLoadPromises.set(ctx, loadPromise);
  return loadPromise;
}

function fetchNamWasmBinary(): Promise<ArrayBuffer> {
  if (!cachedWasmBytesPromise) {
    cachedWasmBytesPromise = fetch(namWasmUrl).then((res) => {
      if (!res.ok) throw new Error(`Failed to fetch NAM WASM (${res.status})`);
      return res.arrayBuffer();
    });
  }
  return cachedWasmBytesPromise;
}

/**
 * Main-thread bridge managing a single persistent `AudioWorkletNode` running
 * Neural Amp Modeler WASM so model weights stay warm across pedalboard edits.
 */
export class NamNodeController {
  private readonly ctx: AudioContext;
  public readonly input: GainNode;
  public readonly output: GainNode;

  private workletNode: AudioWorkletNode | null = null;
  private initPromise: Promise<void> | null = null;
  private loadedProfileId: string | null = null;
  private loadingProfileId: string | null = null;
  private activeLoadPromise: Promise<void> | null = null;
  private requestCounter = 0;
  private pendingResolvers = new Map<number, () => void>();
  private isDisposed = false;

  public onStatusChange: ((status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) | null = null;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    // Pass-through until WASM AudioWorklet initializes
    this.input.connect(this.output);
  }

  public async syncConfig(namCfg: NamConfig, enabled: boolean): Promise<void> {
    if (this.isDisposed) return;

    if (!enabled) {
      this.workletNode?.port.postMessage({
        type: 'setParams',
        inputDb: namCfg.inputDb,
        outputDb: namCfg.outputDb,
        normalize: namCfg.normalize,
        gateThresholdDb: namCfg.gateThresholdDb,
        enabled: false,
        stereoMode: Boolean(namCfg.doubleTrack),
      });
      return;
    }

    await this.ensureWorklet();
    if (this.isDisposed || !this.workletNode) return;

    this.workletNode.port.postMessage({
      type: 'setParams',
      inputDb: namCfg.inputDb,
      outputDb: namCfg.outputDb,
      normalize: namCfg.normalize,
      gateThresholdDb: namCfg.gateThresholdDb,
      enabled: true,
      stereoMode: Boolean(namCfg.doubleTrack),
    });

    if (namCfg.activeProfileId) {
      if (namCfg.activeProfileId === this.loadingProfileId && this.activeLoadPromise) {
        await this.activeLoadPromise;
        return;
      }

      if (namCfg.activeProfileId !== this.loadedProfileId) {
        const targetProfileId = namCfg.activeProfileId;
        const loadTask = (async () => {
          this.onStatusChange?.({ state: 'loading', message: 'Loading NAM capture…' });
          const loaded = await loadNamModelJson(targetProfileId);
          if (this.isDisposed || !this.workletNode) return;

          if (!loaded) {
            this.loadedProfileId = null;
            this.workletNode.port.postMessage({ type: 'unloadModel' });
            this.onStatusChange?.({ state: 'error', message: 'Selected .nam capture was not found.' });
            return;
          }

          const requestId = ++this.requestCounter;
          await new Promise<void>((resolve) => {
            const timeout = window.setTimeout(() => {
              this.pendingResolvers.delete(requestId);
              resolve();
            }, 8000);
            this.pendingResolvers.set(requestId, () => {
              window.clearTimeout(timeout);
              resolve();
            });
            this.workletNode?.port.postMessage({
              type: 'loadModel',
              modelJson: loaded.json,
              requestId,
            });
          });

          if (!this.isDisposed) {
            this.loadedProfileId = targetProfileId;
          }
        })().finally(() => {
          if (this.activeLoadPromise === loadTask) {
            this.activeLoadPromise = null;
            this.loadingProfileId = null;
          }
        });

        this.loadingProfileId = targetProfileId;
        this.activeLoadPromise = loadTask;
        await loadTask;
      }
    } else if (this.loadedProfileId !== null || this.loadingProfileId !== null) {
      this.loadedProfileId = null;
      this.loadingProfileId = null;
      this.activeLoadPromise = null;
      this.workletNode.port.postMessage({ type: 'unloadModel' });
      this.onStatusChange?.({ state: 'idle' });
    }
  }

  private async ensureWorklet(): Promise<void> {
    if (this.workletNode) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        this.onStatusChange?.({ state: 'loading', message: 'Initializing Neural Amp Modeler WASM…' });
        const wasmBytes = await fetchNamWasmBinary();
        await ensureNamWorkletModule(this.ctx);
        if (this.isDisposed) return;

        const node = new AudioWorkletNode(this.ctx, 'nam-audio-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
          outputChannelCount: [2],
          processorOptions: { wasmBinary: wasmBytes.slice(0) },
        });

        node.port.onmessage = (
          event: MessageEvent<{
            type: string;
            requestId?: number;
            success?: boolean;
            message?: string;
            error?: string;
          }>,
        ) => {
          const msg = event.data;
          if (msg.type === 'modelLoaded') {
            if (typeof msg.requestId === 'number') {
              const resolver = this.pendingResolvers.get(msg.requestId);
              if (resolver) {
                this.pendingResolvers.delete(msg.requestId);
                resolver();
              }
            }
            if (msg.success) {
              this.onStatusChange?.({ state: 'ready' });
            } else {
              this.onStatusChange?.({
                state: 'error',
                message: msg.error ?? 'Failed to load .nam model weights.',
              });
            }
          } else if (msg.type === 'error') {
            this.onStatusChange?.({ state: 'error', message: msg.message });
          }
        };

        this.input.disconnect();
        this.input.connect(node);
        node.connect(this.output);
        this.workletNode = node;
      } catch (err) {
        this.initPromise = null;
        this.onStatusChange?.({
          state: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    return this.initPromise;
  }

  public dispose(): void {
    this.isDisposed = true;
    for (const resolve of this.pendingResolvers.values()) resolve();
    this.pendingResolvers.clear();
    try {
      this.input.disconnect();
      this.workletNode?.disconnect();
      this.output.disconnect();
    } catch {
      // Ignore
    }
    this.workletNode = null;
  }
}
