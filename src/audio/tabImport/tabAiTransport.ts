import { getRuntimeCapabilities } from '../runtimeCapabilities';

export type TabProvider = 'openai' | 'gemini';
export const PROVIDER_NAME = { openai: 'OpenAI', gemini: 'Gemini' } as const;
export const OPENAI_TAB_MODEL = 'gpt-6.1-terra';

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

export async function postTabAi(
  provider: TabProvider,
  model: string,
  payload: object,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<number> {
  signal?.throwIfAborted();
  if (!isTabAiDesktop()) {
    if (provider !== 'gemini' || !webGeminiKey) throw new Error('No active tab import key.');
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) + ':streamGenerateContent?alt=sse';
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': webGeminiKey },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return response.status;
    if (!response.body) throw new Error('Missing provider response.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        onChunk(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return response.status;
  }

  const { invoke, Channel } = await import('@tauri-apps/api/core');
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  let received = 0;
  let expected: number | undefined;
  let finished!: () => void;
  const delivered = new Promise<void>(resolve => { finished = resolve; });
  const channel = new Channel<string>(text => {
    if (!signal?.aborted) onChunk(text);
    if (++received === expected) finished();
  });
  const cancel = () => {
    finished();
    void invoke('tab_ai_cancel', { requestId }).catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await invoke<{ status: number; chunks: number }>('tab_ai_stream', {
      provider, requestId, model, payload, onChunk: channel,
    });
    // Channel delivery can finish after the command resolves.
    expected = response.chunks;
    if (received !== expected) {
      timer = setTimeout(finished, 10_000);
      await delivered;
    }
    signal?.throwIfAborted();
    if (received !== expected) throw new Error('Incomplete desktop stream.');
    return response.status;
  } catch (error) {
    signal?.throwIfAborted();
    throw transportError(provider, error);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Keep raw IPC errors (including request context) out of the UI and error causes.
function transportError(provider: TabProvider, error: unknown) {
  if (error === 'request_too_large') return new Error('Image too large. Split the score into smaller sections.');
  if (error === 'timeout') return new Error('Tab import timed out. Try a smaller section.');
  if (error === 'missing_key') return new Error('Enter your API key again in Settings.');
  return new Error('Could not complete the ' + PROVIDER_NAME[provider] + ' request.');
}
