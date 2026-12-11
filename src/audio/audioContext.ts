let sharedContext: AudioContext | null = null;

/** Returns the lazily created shared Web Audio context across metronome, chimes, and tuner. */
export function getSharedAudioContext(): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed') {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedContext = new AudioCtx({ latencyHint: 'interactive' });
  }
  return sharedContext;
}

/**
 * Must be called synchronously inside a user tap/click handler on iOS WKWebView / Safari
 * so `AudioContext` transitions out of `'suspended'` or `'interrupted'` before async work runs.
 */
export function unlockAudioContextSynchronously(ctx: AudioContext): void {
  try {
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      // Triggering a 1-sample silent buffer synchronously inside the gesture unlocks WebKit audio
      // reliably even after an iOS AVAudioSession interruption.
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 48_000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // Ignore in non-browser / mock audio environments.
  }
}
