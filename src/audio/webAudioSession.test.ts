import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAudioContext, unlockAudioContextSynchronously } from './audioContext';
import {
  acquireWebAudioRecordSessionLease,
  ensureWebAudioPlaybackSession,
  resetWebAudioSessionStateForTests,
  type WebAudioSessionType,
} from './webAudioSession';

interface MockAudioSession {
  type: WebAudioSessionType;
  setterCalls: WebAudioSessionType[];
}

function installMockAudioSession(initial: WebAudioSessionType = 'auto'): MockAudioSession {
  let current: WebAudioSessionType = initial;
  const setterCalls: WebAudioSessionType[] = [];
  const session: MockAudioSession = {
    get type() {
      return current;
    },
    set type(next: WebAudioSessionType) {
      current = next;
      setterCalls.push(next);
    },
    setterCalls,
  };
  Object.defineProperty(navigator, 'audioSession', {
    configurable: true,
    value: session,
  });
  return session;
}

describe('webAudioSession', () => {
  const originalAudioSessionDescriptor = Object.getOwnPropertyDescriptor(navigator, 'audioSession');

  beforeEach(() => {
    resetWebAudioSessionStateForTests();
  });

  afterEach(() => {
    resetWebAudioSessionStateForTests();
    if (originalAudioSessionDescriptor) {
      Object.defineProperty(navigator, 'audioSession', originalAudioSessionDescriptor);
    } else {
      Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'audioSession');
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sets navigator.audioSession.type to playback idempotently and re-asserts if OS resets to auto', () => {
    const session = installMockAudioSession('auto');

    ensureWebAudioPlaybackSession();
    expect(session.type).toBe('playback');
    expect(session.setterCalls).toEqual(['playback']);

    // Repeated calls do not churn the setter when already 'playback'.
    ensureWebAudioPlaybackSession();
    expect(session.setterCalls).toEqual(['playback']);

    // If iOS resets the session back to 'auto', calling ensureWebAudioPlaybackSession restores it.
    session.type = 'auto';
    ensureWebAudioPlaybackSession();
    expect(session.type).toBe('playback');
    expect(session.setterCalls).toEqual(['playback', 'auto', 'playback']);
  });

  it('switches to play-and-record while Web mic leases are active and restores playback afterward', () => {
    const session = installMockAudioSession('auto');
    ensureWebAudioPlaybackSession();
    expect(session.type).toBe('playback');

    const releaseFirst = acquireWebAudioRecordSessionLease();
    expect(session.type).toBe('play-and-record');

    // Playback calls during an active mic capture must NOT downgrade from play-and-record.
    ensureWebAudioPlaybackSession();
    expect(session.type).toBe('play-and-record');

    // Overlapping second mic lease keeps play-and-record until both release.
    const releaseSecond = acquireWebAudioRecordSessionLease();
    releaseFirst();
    releaseFirst(); // Idempotent double-release must not drop the second lease.
    expect(session.type).toBe('play-and-record');

    releaseSecond();
    expect(session.type).toBe('playback');
  });

  it('restores the previous session type when playback was never requested', () => {
    const session = installMockAudioSession('ambient');
    const release = acquireWebAudioRecordSessionLease();
    expect(session.type).toBe('play-and-record');

    release();
    expect(session.type).toBe('ambient');
  });

  it('is a safe no-op when navigator.audioSession is missing or throws on write', () => {
    Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'audioSession');
    expect(() => ensureWebAudioPlaybackSession()).not.toThrow();
    const releaseMissing = acquireWebAudioRecordSessionLease();
    expect(() => releaseMissing()).not.toThrow();

    Object.defineProperty(navigator, 'audioSession', {
      configurable: true,
      value: {
        get type(): WebAudioSessionType {
          return 'auto';
        },
        set type(_next: WebAudioSessionType) {
          throw new Error('read-only audioSession');
        },
      },
    });
    expect(() => ensureWebAudioPlaybackSession()).not.toThrow();
    const releaseReadOnly = acquireWebAudioRecordSessionLease();
    expect(() => releaseReadOnly()).not.toThrow();
  });

  it('configures playback audioSession from unlockAudioContextSynchronously and createAudioContext', () => {
    const session = installMockAudioSession('auto');
    const fakeCtx = {
      state: 'suspended',
      sampleRate: 48_000,
      resume: vi.fn().mockResolvedValue(undefined),
      createBuffer: vi.fn(() => ({})),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
      })),
      destination: {},
    } as unknown as AudioContext;

    unlockAudioContextSynchronously(fakeCtx);
    expect(session.type).toBe('playback');

    // Reset and verify createAudioContext also ensures playback session.
    session.type = 'auto';
    class FakeAudioContext {
      public readonly state = 'suspended';
    }
    vi.stubGlobal('window', { AudioContext: FakeAudioContext });
    createAudioContext();
    expect(session.type).toBe('playback');
  });
});
