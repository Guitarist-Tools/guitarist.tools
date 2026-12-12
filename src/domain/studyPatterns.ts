import type { TabBar } from './tabModel';
import type { GuitarTuningConfig } from './tuning';

/** Original 17-sixteenth figure. Seven full cycles and nine more slots
 * fit in eight bars. The last fragment ends on the upper string. */
export function displacedRiff(tuning: GuitarTuningConfig): TabBar[] {
  const low = tuning.stringCount - 1;
  const pedal = { stringIndex: low, fret: 0 };
  const second = { stringIndex: low, fret: 1 };
  const third = { stringIndex: low, fret: 3 };
  const upper = { stringIndex: low - 1, fret: 1 };
  const cell = [
    pedal, pedal, null,   pedal, null, null,   second, null,
    upper, null, pedal,   pedal, null,         third, null, pedal, null,
  ];
  const stepsPerBar = 16;
  return Array.from({ length: 8 }, (_, index) => ({
    index, beats: 4, beatType: 4, stepsPerBar,
    columns: Array.from({ length: stepsPerBar }, (_, stepInBar) => {
      const position = (index * stepsPerBar + stepInBar) % cell.length;
      const note = cell[position];
      const column = { id: index + '-' + stepInBar, barIndex: index, stepInBar };
      if (!note) return { ...column, notes: [], restDurationSteps: 1 };
      return { ...column, isPalmMuted: note === pedal, notes: [{
        ...note, midiNote: tuning.midiNotes[note.stringIndex]! + note.fret,
        durationSteps: 1, accent: position === 0,
      }] };
    }),
  }));
}
