import { getRuntimeCapabilities } from '../runtimeCapabilities';

export type TabProvider = 'openai' | 'gemini';
export const PROVIDER_NAME = { openai: 'OpenAI', gemini: 'Gemini' } as const;
export const OPENAI_TAB_MODEL = 'gpt-6.1-terra';

const MAX_KEY_LENGTH = 1024;
const VALID_KEY_PATTERN = /^[\x21-\x7e]+$/;
const WEB_REQUEST_TIMEOUT_MS = 180_000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const STREAM_DRAIN_TIMEOUT_MS = 10_000;

const TRANSPORT_ERRORS: Readonly<Record<string, string>> = {
  request_too_large: 'Image too large. Split the score into smaller sections.',
  response_too_large: 'Provider response was too large. Try importing fewer pages at a time.',
  timeout: 'Tab import timed out. Try a smaller section.',
  missing_key: 'Enter your API key again in Settings.',
  busy: 'Another tab import is already running. Wait for it to finish and try again.',
};

export function isTabAiDesktop(): boolean {
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  return isDesktopApp && !isMobileNativeApp;
}

// Never serialize these values. Desktop credentials live in the Rust process.
let webGeminiKey = '';
let preferred: TabProvider | undefined;
const headerConsent = new Set<TabProvider>();

export function setHeaderConsent(provider: TabProvider, allowed: boolean) {
  if (allowed) headerConsent.add(provider);
  else headerConsent.delete(provider);
}

export function canReadHeader(provider: TabProvider) {
  return headerConsent.has(provider);
}

export async function setTabKey(provider: TabProvider, value: string) {
  const key = value.trim();
  if (isTabAiDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('tab_ai_set_key', { provider, key });
  } else if (provider === 'gemini') {
    if (key && (key.length > MAX_KEY_LENGTH || !VALID_KEY_PATTERN.test(key))) {
      throw new Error('Invalid API key format.');
    }
    webGeminiKey = key;
  } else {
    throw new Error('OpenAI imports require the desktop app.');
  }
  if (key) preferred = provider;
  else headerConsent.delete(provider);
}

export async function configuredProviders(): Promise<TabProvider[]> {
  if (!isTabAiDesktop()) return webGeminiKey ? ['gemini'] : [];
  const { invoke } = await import('@tauri-apps/api/core');
  const providers: TabProvider[] = preferred === 'gemini' ? ['gemini', 'openai'] : ['openai', 'gemini'];
  const enabled = await Promise.all(providers.map(provider =>
    invoke<boolean>('tab_ai_has_key', { provider }).catch(() => false),
  ));
  return providers.filter((_, i) => enabled[i]);
}

function createTimeoutController(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(TRANSPORT_ERRORS.timeout));
  }, timeoutMs);
  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

async function readWebResponseStream(
  body: ReadableStream<Uint8Array>,
  onChunk: (text: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        throw new Error(TRANSPORT_ERRORS.response_too_large);
      }
      const text = decoder.decode(value, { stream: true });
      if (text) onChunk(text);
    }
    const trailing = decoder.decode();
    if (trailing) onChunk(trailing);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function postWebGemini(
  provider: TabProvider,
  model: string,
  payload: object,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<number> {
  if (provider !== 'gemini' || !webGeminiKey) throw new Error('No active tab import key.');
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
  const timeout = createTimeoutController(signal, WEB_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: timeout.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': webGeminiKey },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return response.status;
    if (!response.body) throw new Error('Missing provider response.');
    await readWebResponseStream(response.body, onChunk);
    return response.status;
  } catch (error) {
    if (timeout.isTimedOut()) throw new Error(TRANSPORT_ERRORS.timeout, { cause: error });
    signal?.throwIfAborted();
    throw error;
  } finally {
    timeout.cleanup();
  }
}

async function postDesktopTabAi(
  provider: TabProvider,
  model: string,
  payload: object,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<number> {
  const { invoke, Channel } = await import('@tauri-apps/api/core');
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  let received = 0;
  let expected: number | undefined;
  let chunkError: unknown;
  let finished!: () => void;
  const delivered = new Promise<void>(resolve => { finished = resolve; });
  const channel = new Channel<string>(text => {
    try {
      if (!signal?.aborted && chunkError === undefined) onChunk(text);
    } catch (err) {
      chunkError = err;
    } finally {
      if (++received === expected) finished();
    }
  });
  const cancel = () => {
    finished();
    void invoke('tab_ai_cancel', { requestId }).catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let response: { status: number; chunks: number };
    try {
      response = await invoke<{ status: number; chunks: number }>('tab_ai_stream', {
        provider, requestId, model, payload, onChunk: channel,
      });
    } catch (error) {
      signal?.throwIfAborted();
      throw transportError(provider, error);
    }
    // Channel delivery can finish after the command resolves.
    expected = response.chunks;
    if (received !== expected) {
      timer = setTimeout(finished, STREAM_DRAIN_TIMEOUT_MS);
      await delivered;
    }
    signal?.throwIfAborted();
    if (chunkError !== undefined) throw chunkError;
    if (received !== expected) throw new Error('Incomplete desktop stream.');
    return response.status;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function postTabAi(
  provider: TabProvider,
  model: string,
  payload: object,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<number> {
  signal?.throwIfAborted();
  if (!isTabAiDesktop()) {
    return postWebGemini(provider, model, payload, onChunk, signal);
  }
  return postDesktopTabAi(provider, model, payload, onChunk, signal);
}

// Keep raw IPC errors (including request context) out of the UI and error causes.
function transportError(provider: TabProvider, error: unknown) {
  if (typeof error === 'string' && error in TRANSPORT_ERRORS) {
    return new Error(TRANSPORT_ERRORS[error]);
  }
  return new Error('Could not complete the ' + PROVIDER_NAME[provider] + ' request.');
}
