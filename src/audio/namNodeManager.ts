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
    cachedWasmBytesPromise = fetch(namWasmUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch NAM WASM (${res.status})`);
        return res.arrayBuffer();
      })
      .catch((err) => {
        cachedWasmBytesPromise = null;
        throw err;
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
  private readonly monoOnly: boolean;
  public readonly input: GainNode;
  public readonly output: GainNode;

  private workletNode: AudioWorkletNode | null = null;
  private initPromise: Promise<void> | null = null;
  private loadedProfileId: string | null = null;
  private loadingProfileId: string | null = null;
  private activeLoadPromise: Promise<void> | null = null;
  private requestCounter = 0;
  private loadSeq = 0;
  private pendingResolvers = new Map<number, (success: boolean) => void>();
  private isDisposed = false;

  public onStatusChange: ((status: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string }) => void) | null = null;

  constructor(ctx: AudioContext, opts?: { monoOnly?: boolean }) {
    this.ctx = ctx;
    this.monoOnly = Boolean(opts?.monoOnly);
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

      // A different in-flight capture may already be on its way to the worklet.
      // Supersede it even when switching back to the last confirmed profile.
      if (namCfg.activeProfileId !== this.loadedProfileId || this.loadingProfileId !== null) {
        const targetProfileId = namCfg.activeProfileId;
        const seq = ++this.loadSeq;
        const loadTask = (async () => {
          this.onStatusChange?.({ state: 'loading', message: 'Loading NAM capture…' });
          const loaded = await loadNamModelJson(targetProfileId);
          if (this.isDisposed || !this.workletNode || seq !== this.loadSeq) return;

          if (!loaded) {
            this.loadedProfileId = null;
            this.workletNode.port.postMessage({ type: 'unloadModel' });
            this.onStatusChange?.({ state: 'error', message: 'Selected .nam capture was not found.' });
            return;
          }

          const requestId = ++this.requestCounter;
          const ok = await new Promise<boolean>((resolve) => {
            const timeout = window.setTimeout(() => {
              this.pendingResolvers.delete(requestId);
              resolve(false);
            }, 8000);
            this.pendingResolvers.set(requestId, (success) => {
              window.clearTimeout(timeout);
              resolve(success);
            });
            this.workletNode?.port.postMessage({
              type: 'loadModel',
              modelJson: loaded.json,
              requestId,
            });
          });

          if (!this.isDisposed && seq === this.loadSeq) {
            this.loadedProfileId = ok ? targetProfileId : null;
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
      this.loadSeq += 1;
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
          processorOptions: { wasmBinary: wasmBytes.slice(0), monoOnly: this.monoOnly },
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
                resolver(Boolean(msg.success));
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
            for (const resolve of this.pendingResolvers.values()) resolve(false);
            this.pendingResolvers.clear();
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
    this.loadSeq += 1;
    for (const resolve of this.pendingResolvers.values()) resolve(false);
    this.pendingResolvers.clear();
    const node = this.workletNode;
    this.workletNode = null;
    this.onStatusChange = null;
    try {
      this.input.disconnect();
      if (node) {
        // Let the AudioWorklet thread receive `'dispose'` and close its own port; closing the
        // main-thread port synchronously on the same tick can discard the message in WebKit.
        node.port.postMessage({ type: 'dispose' });
        node.port.onmessage = null;
        node.disconnect();
      }
      this.output.disconnect();
    } catch {
      // Ignore
    }
  }
}
