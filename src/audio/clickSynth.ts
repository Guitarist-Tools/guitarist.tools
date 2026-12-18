import type { MetronomeSound } from '../domain/types';

/**
 * Synthesizes a single drift-free metronome click at an exact Web Audio clock timestamp.
 * The scheduler can disconnect the returned envelope to cancel a future click.
 */
export function triggerMetronomeClick(
  ctx: AudioContext,
  destination: AudioNode,
  time: number,
  gain: number,
  soundType: MetronomeSound,
  isAccent: boolean,
  isBeat: boolean,
): GainNode | undefined {
  if (gain <= 0) return;

  const envelope = ctx.createGain();
  envelope.connect(destination);

  if (soundType === 'woodblock') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1480 : isBeat ? 1120 : 880, time);
    osc.frequency.exponentialRampToValueAtTime(
      isAccent ? 740 : isBeat ? 560 : 440,
      time + 0.015,
    );
    envelope.gain.setValueAtTime(gain * 0.65, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
    osc.connect(envelope);
    osc.onended = () => {
      osc.onended = null;
      try {
        osc.disconnect();
        envelope.disconnect();
      } catch {
        // Already disconnected during context teardown.
      }
    };
    osc.start(time);
    osc.stop(time + 0.06);
    return envelope;
  }

  if (soundType === 'cowbell') {
    const ratio = isAccent ? 1.2 : isBeat ? 1.0 : 0.85;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3;
    filter.frequency.value = 800 * ratio;
    filter.connect(envelope);
    envelope.gain.setValueAtTime(gain * 0.35, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    let remaining = 2;
    for (const freq of [540, 800]) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = freq * ratio;
      osc.connect(filter);
      osc.onended = () => {
        osc.onended = null;
        try {
          osc.disconnect();
        } catch {
          // Already disconnected.
        }
        remaining -= 1;
        if (remaining === 0) {
          try {
            filter.disconnect();
            envelope.disconnect();
          } catch {
            // Already disconnected.
          }
        }
      };
      osc.start(time);
      osc.stop(time + 0.1);
    }
    return envelope;
  }

  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = isAccent ? 1050 : isBeat ? 800 : 600;
  envelope.gain.setValueAtTime(gain * 0.6, time);
  envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
  osc.connect(envelope);
  osc.onended = () => {
    osc.onended = null;
    try {
      osc.disconnect();
      envelope.disconnect();
    } catch {
      // Already disconnected during context teardown.
    }
  };
  osc.start(time);
  osc.stop(time + 0.05);
  return envelope;
}
