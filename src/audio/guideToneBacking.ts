import { bassPitchClass, getChordQuality, type ChordSpec } from '../domain/chordCatalog';

/** Short, soft chord on the same clock as the downbeat. Disconnect the bus to cancel a scheduled change. */
export function scheduleGuideChord(
  ctx: AudioContext, bus: GainNode, chord: ChordSpec, time: number, duration: number,
) {
  const notes = new Set([36 + bassPitchClass(chord)]);
  for (const layer of [chord.lower, chord]) {
    if (!layer) continue;
    const root = (layer === chord && chord.lower ? 60 : 48) + layer.rootPc;
    for (const interval of getChordQuality(layer.quality).intervals) notes.add(root + interval);
  }
  const envelope = ctx.createGain();
  const end = time + Math.min(2, duration * 0.8);
  envelope.gain.setValueAtTime(0, time);
  envelope.gain.linearRampToValueAtTime(0.22 / notes.size, time + 0.015);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);
  envelope.connect(bus);
  let remaining = notes.size;
  for (const midi of notes) {
    const voice = ctx.createOscillator();
    voice.type = 'triangle';
    voice.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    voice.connect(envelope);
    voice.onended = () => {
      voice.disconnect();
      if (--remaining === 0) envelope.disconnect();
    };
    voice.start(time);
    voice.stop(end);
  }
}
