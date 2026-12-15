import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRuntimeCapabilities } from '../runtimeCapabilities';
import { postTabAi, setTabKey } from './tabAiTransport';

vi.mock('../runtimeCapabilities', () => ({
  getRuntimeCapabilities: vi.fn(() => ({
    isDesktopApp: false,
    isMobileNativeApp: false,
  })),
}));

const invokeMock = vi.fn();

class FakeChannel<T> {
  onmessage: (message: T) => void;
  constructor(handler: (message: T) => void) {
    this.onmessage = handler;
  }
}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  Channel: FakeChannel,
}));

const runtimeMock = vi.mocked(getRuntimeCapabilities);

afterEach(async () => {
  runtimeMock.mockReturnValue({
    isDesktopApp: false,
    isMobileNativeApp: false,
  } as ReturnType<typeof getRuntimeCapabilities>);
  invokeMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await setTabKey('gemini', '');
});

describe('tabAiTransport', () => {
  it('validates web Gemini API key characters and length immediately in setTabKey', async () => {
    await expect(setTabKey('gemini', 'valid-key_123')).resolves.toBeUndefined();
    await expect(setTabKey('gemini', '')).resolves.toBeUndefined();
    await expect(setTabKey('gemini', 'bad key with spaces')).rejects.toThrow(/Invalid API key/);
    await expect(setTabKey('gemini', 'bad\nkey')).rejects.toThrow(/Invalid API key/);
    await expect(setTabKey('gemini', 'k'.repeat(1025))).rejects.toThrow(/Invalid API key/);
    await expect(setTabKey('gemini', 'key-é')).rejects.toThrow(/Invalid API key/);
  });

  it('enforces the 32 MiB decoded response cap for web Gemini streams', async () => {
    await setTabKey('gemini', 'valid-web-key');
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 33) controller.enqueue(chunk);
        else controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200 })));

    await expect(postTabAi('gemini', 'gemini-4-hydrogen', {}, () => {}))
      .rejects.toThrow(/too large/i);
  });

  it('aborts web Gemini requests when the 180s timeout expires', async () => {
    vi.useFakeTimers();
    await setTabKey('gemini', 'valid-web-key');
    vi.stubGlobal('fetch', vi.fn((_url, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    })));

    const pending = postTabAi('gemini', 'gemini-4-hydrogen', {}, () => {});
    const assertion = expect(pending).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(180_000);
    await assertion;
  });

  it('maps desktop busy and response_too_large IPC errors to specific user messages', async () => {
    runtimeMock.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
    } as ReturnType<typeof getRuntimeCapabilities>);

    invokeMock.mockRejectedValueOnce('busy');
    await expect(postTabAi('openai', 'gpt-6.1-terra', {}, () => {}))
      .rejects.toThrow(/already running/i);

    invokeMock.mockRejectedValueOnce('response_too_large');
    await expect(postTabAi('gemini', 'gemini-4-hydrogen', {}, () => {}))
      .rejects.toThrow(/too large/i);
  });

  it('still completes desktop channel delivery without hanging when onChunk throws', async () => {
    runtimeMock.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
    } as ReturnType<typeof getRuntimeCapabilities>);

    invokeMock.mockImplementationOnce(async (_cmd: string, args: { onChunk: FakeChannel<string> }) => {
      queueMicrotask(() => {
        args.onChunk.onmessage('chunk-1');
        args.onChunk.onmessage('chunk-2');
      });
      return { status: 200, chunks: 2 };
    });

    await expect(
      postTabAi('openai', 'gpt-6.1-terra', {}, () => {
        throw new Error('consumer failed');
      }),
    ).rejects.toThrow('consumer failed');
  });
});
