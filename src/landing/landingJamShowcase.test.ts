import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatJamStatus, initJamShowcase, resolveAudioSrc } from './landingJamShowcase';

interface MockButton {
  dataset: Record<string, string>;
  attrs: Record<string, string>;
  classes: Set<string>;
  listeners: Record<string, Array<() => void>>;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  addEventListener: (type: string, cb: () => void) => void;
  click: () => void;
  classList: {
    toggle: (token: string, force?: boolean) => boolean;
    contains: (token: string) => boolean;
  };
}

function makeMockButton(dataset: Record<string, string>): MockButton {
  const attrs: Record<string, string> = {};
  const classes = new Set<string>();
  const listeners: Record<string, Array<() => void>> = {};
  return {
    dataset,
    attrs,
    classes,
    listeners,
    setAttribute(k, v) {
      attrs[k] = v;
    },
    getAttribute(k) {
      return attrs[k] ?? null;
    },
    addEventListener(type, cb) {
      (listeners[type] ??= []).push(cb);
    },
    click() {
      for (const cb of listeners.click ?? []) cb();
    },
    classList: {
      toggle(token, force) {
        if (force === undefined) {
          if (classes.has(token)) {
            classes.delete(token);
            return false;
          }
          classes.add(token);
          return true;
        }
        if (force) classes.add(token);
        else classes.delete(token);
        return force;
      },
      contains(token) {
        return classes.has(token);
      },
    },
  };
}

function mountShowcaseDom() {
  const playBtn = makeMockButton({});
  const statusEl = { textContent: '' };
  const q4Btn = makeMockButton({ jamTier: 'q4' });
  const q8Btn = makeMockButton({ jamTier: 'q8' });
  const mixBtn = makeMockButton({ jamMix: 'mix' });
  const bandBtn = makeMockButton({ jamMix: 'band' });

  const root = {
    classList: makeMockButton({}).classList,
    querySelector(sel: string) {
      if (sel === '[data-jam-play]') return playBtn;
      if (sel === '[data-jam-status]') return statusEl;
      return null;
    },
    querySelectorAll(sel: string) {
      if (sel === '[data-jam-tier]') return [q4Btn, q8Btn];
      if (sel === '[data-jam-mix]') return [mixBtn, bandBtn];
      return [];
    },
  };

  globalThis.document = {
    getElementById: (id: string) => (id === 'jam-showcase' ? root : null),
    addEventListener: () => {},
  } as unknown as Document;

  return { playBtn, statusEl, q4Btn, q8Btn, mixBtn, bandBtn };
}

describe('landingJamShowcase', () => {
  const origDocument = globalThis.document;
  const origWindow = globalThis.window;
  const origAudio = globalThis.Audio;

  beforeEach(() => {
    vi.restoreAllMocks();
    globalThis.window = {
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
    } as unknown as Window & typeof globalThis;
  });

  afterEach(() => {
    globalThis.document = origDocument;
    globalThis.window = origWindow;
    globalThis.Audio = origAudio;
  });

  it('formats status readouts and resolves both webm and m4a stems', () => {
    expect(formatJamStatus('q4', 'mix')).toBe('4-bit Fast (GPTQ) · Guitar + AI Band');
    expect(formatJamStatus('q8', 'band')).toBe('8-bit Studio · AI Band Only');
    expect(resolveAudioSrc('q8', 'band')).toEqual({
      webm: './demo-jam/q8-band.webm',
      m4a: './demo-jam/q8-band.m4a',
    });
  });

  it('updates status text immediately on tier and mix toggles even before pressing Play', () => {
    const { statusEl, q4Btn, q8Btn, mixBtn, bandBtn } = mountShowcaseDom();

    initJamShowcase();
    expect(statusEl.textContent).toBe('4-bit Fast (GPTQ) · Guitar + AI Band');

    q8Btn.click();
    expect(q8Btn.getAttribute('aria-pressed')).toBe('true');
    expect(q4Btn.getAttribute('aria-pressed')).toBe('false');
    expect(statusEl.textContent).toBe('8-bit Studio · Guitar + AI Band');

    bandBtn.click();
    expect(bandBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mixBtn.getAttribute('aria-pressed')).toBe('false');
    expect(statusEl.textContent).toBe('8-bit Studio · AI Band Only');

    q4Btn.click();
    expect(statusEl.textContent).toBe('4-bit Fast (GPTQ) · AI Band Only');
  });

  it('falls back cleanly from .webm to .m4a when play fails or error fires without clobbering playing UI', async () => {
    const { playBtn } = mountShowcaseDom();
    const listeners: Record<string, Array<() => void>> = {};
    const playedSrcs: string[] = [];

    class FakeAudio {
      preload = '';
      loop = false;
      paused = true;
      currentTime = 0;
      readyState = 1;
      duration = 10;
      src = '';

      canPlayType(type: string) {
        return type.includes('webm') ? 'probably' : '';
      }
      addEventListener(type: string, cb: () => void) {
        (listeners[type] ??= []).push(cb);
      }
      load() {}
      async play() {
        playedSrcs.push(this.src);
        if (this.src.endsWith('.webm')) {
          for (const cb of listeners.error ?? []) cb();
          throw new Error('NotSupportedError');
        }
        this.paused = false;
        for (const cb of listeners.play ?? []) cb();
      }
      pause() {
        this.paused = true;
      }
    }

    globalThis.Audio = FakeAudio as unknown as typeof Audio;
    initJamShowcase();
    playBtn.click();

    await vi.waitFor(() => expect(playedSrcs).toContain('./demo-jam/q4-mix.m4a'));
    await Promise.resolve();
    expect(playedSrcs).toEqual(['./demo-jam/q4-mix.webm', './demo-jam/q4-mix.m4a']);
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('ignores AbortError during rapid tier/mix switching so stale requests never overwrite the active selection', async () => {
    const { playBtn, q8Btn, bandBtn, statusEl } = mountShowcaseDom();
    const listeners: Record<string, Array<() => void>> = {};
    const pendingPlayResolvers: Array<{ src: string; resolve: () => void; reject: (err: unknown) => void }> = [];

    class RacingAudio {
      preload = '';
      loop = false;
      paused = false;
      currentTime = 0;
      readyState = 1;
      duration = 10;
      src = '';

      canPlayType(type: string) {
        return type.includes('webm') ? 'probably' : '';
      }
      addEventListener(type: string, cb: () => void) {
        (listeners[type] ??= []).push(cb);
      }
      load() {}
      play() {
        const currentSrc = this.src;
        return new Promise<void>((resolve, reject) => {
          pendingPlayResolvers.push({ src: currentSrc, resolve, reject });
        });
      }
      pause() {
        this.paused = true;
      }
    }

    globalThis.Audio = RacingAudio as unknown as typeof Audio;
    initJamShowcase();

    playBtn.click();
    q8Btn.click();
    bandBtn.click();

    expect(pendingPlayResolvers.map((p) => p.src)).toEqual([
      './demo-jam/q4-mix.webm',
      './demo-jam/q8-mix.webm',
      './demo-jam/q8-band.webm',
    ]);

    const abortErr = Object.assign(new Error('The play() request was interrupted by a new load request.'), {
      name: 'AbortError',
    });
    pendingPlayResolvers[0]!.reject(abortErr);
    pendingPlayResolvers[1]!.reject(abortErr);
    pendingPlayResolvers[2]!.resolve();
    for (const cb of listeners.play ?? []) cb();

    await Promise.resolve();
    await Promise.resolve();

    // Must not fall back to q4-mix.m4a or q8-mix.m4a or revert aria-pressed to false
    expect(pendingPlayResolvers).toHaveLength(3);
    expect(statusEl.textContent).toBe('8-bit Studio · AI Band Only');
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');
  });
});
