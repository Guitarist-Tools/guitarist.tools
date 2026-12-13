import { downsampleFloat32ToInt16Pcm, encodeInt16PcmToWavBlob } from '../audio/pcmAudioEncoder';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import type { TabMaterial } from '../domain/studyTypes';
import { validateMaterial } from '../domain/studyValidation';
import type { TabBar, TabColumn } from '../domain/tabModel';
import { getTracksEngineStatus, startTracksEngine } from './tracksApi';

export const MAX_SUGGESTION_SECONDS = 60;
export const MAX_SUGGESTION_BARS = 64;
const BASIC_PITCH_RATE = 22_050;

export class TranscriptionEngineUnavailable extends Error {}

export function canSuggestTab(): boolean {
  return getRuntimeCapabilities().isTrackExtractionAvailable;
}

function selectionWav(buffer: AudioBuffer, start: number, end: number): Blob {
  const first = Math.ceil(start * buffer.sampleRate);
  // Decode durations can differ by a few ms after relinking. Pad only the missing tail.
  const last = Math.ceil(end * buffer.sampleRate);
  const mono = new Float32Array(last - first);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel).subarray(first, last);
    for (let i = 0; i < samples.length; i++) {
      mono[i] = mono[i]! + samples[i]! / buffer.numberOfChannels;
    }
  }
  const pcm = downsampleFloat32ToInt16Pcm(mono, buffer.sampleRate, BASIC_PITCH_RATE);
  return encodeInt16PcmToWavBlob([pcm], BASIC_PITCH_RATE);
}

/** The decoder counts slots across measures. Split each sustain at the barline
 * and let the next attack on the same string end it, even on the downbeat. */
function splitSustains(bars: TabBar[]) {
  for (const bar of bars) {
    const downbeat = bars[bar.index + 1]?.columns[0]?.notes;
    const nextAttack = new Map<number, number>();
    for (let step = bar.stepsPerBar - 1; step >= 0; step--) {
      for (const note of bar.columns[step]!.notes) {
        const { stringIndex, fret, midiNote } = note;
        const end = Math.min(step + (note.durationSteps ?? 1), nextAttack.get(stringIndex) ?? Infinity);
        if (end <= step) throw new Error('Duplicate transcription string');
        note.durationSteps = Math.min(end, bar.stepsPerBar) - step;
        if (end > bar.stepsPerBar && downbeat && !downbeat.some(n => n.stringIndex === stringIndex)) {
          downbeat.push({ stringIndex, fret, midiNote, tied: true, durationSteps: end - bar.stepsPerBar });
        }
        nextAttack.set(stringIndex, step);
      }
    }
    downbeat?.sort((a, b) => a.stringIndex - b.stringIndex);
  }
}

/** The extractor returns sparse attacks at sounding pitch. TAB stores written fret pitches. */
function suggestedBars(tab: TabMaterial, raw: TabBar[]): TabBar[] {
  if (!Array.isArray(raw) || raw.length !== tab.bars.length) throw new Error('Unexpected bar count');
  const bars = tab.bars.map((bar, index) => {
    const result = raw[index]!;
    if (result.index !== index || result.stepsPerBar !== bar.stepsPerBar || !Array.isArray(result.columns)) {
      throw new Error('Unexpected transcription grid');
    }
    const columns: TabColumn[] = Array.from({ length: bar.stepsPerBar }, (_, stepInBar) => ({
      id: `b${index}-s${stepInBar}`, barIndex: index, stepInBar, notes: [],
    }));
    for (const { stepInBar, notes, isPalmMuted } of result.columns) {
      const column = columns[stepInBar];
      if (!column || column.notes.length) throw new Error('Invalid transcription step');
      column.notes = notes.map(({ stringIndex, fret, midiNote, durationSteps, technique, tied }) => {
        if (midiNote !== tab.tuning.midiNotes[stringIndex]! + fret + tab.capo) {
          throw new Error('Unexpected transcription pitch');
        }
        return {
          stringIndex, fret, midiNote: midiNote - tab.capo, durationSteps, technique,
          ...(tied === true ? { tied } : {}),
        };
      });
      if (isPalmMuted) column.isPalmMuted = true;
    }
    return { ...bar, index, columns };
  });
  if (!validateMaterial({ ...tab, bars })) throw new Error('Invalid suggested TAB');
  splitSustains(bars);
  for (const bar of bars) {
    let cursor = 0;
    for (const { stepInBar, notes } of bar.columns) {
      if (!notes.length) continue;
      if (stepInBar > cursor) bar.columns[cursor]!.restDurationSteps = stepInBar - cursor;
      cursor = Math.max(cursor, ...notes.map(n => stepInBar + (n.durationSteps ?? 1)));
    }
    if (cursor < bar.stepsPerBar) bar.columns[cursor]!.restDurationSteps = bar.stepsPerBar - cursor;
  }
  return bars;
}

/** Only the selected audio and musical grid go to the local desktop engine. */
export async function suggestTab(
  buffer: AudioBuffer,
  tab: TabMaterial,
  boundaries: readonly number[],
  signal: AbortSignal,
): Promise<TabBar[]> {
  signal.throwIfAborted();
  if (!canSuggestTab()) throw new TranscriptionEngineUnavailable();
  const start = boundaries[0]!;
  const end = boundaries[boundaries.length - 1]!;
  if (!tab.bars.length || tab.bars.length > MAX_SUGGESTION_BARS
    || tab.bars.reduce((sum, bar) => sum + bar.stepsPerBar, 0) > 4096
    || boundaries.length !== tab.bars.length + 1 || start < 0 || start >= buffer.duration || end > buffer.duration + 0.05
    || end - start > MAX_SUGGESTION_SECONDS
    || boundaries.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= boundaries[i - 1]!))) {
    throw new RangeError('Invalid transcription selection');
  }
  let status = await getTracksEngineStatus();
  signal.throwIfAborted();
  if (status?.pythonReady && !status.running) status = await startTracksEngine();
  signal.throwIfAborted();
  if (!status?.running || !status.apiUrl || !/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(status.apiUrl)) {
    throw new TranscriptionEngineUnavailable();
  }
  const grid = {
    instrument: tab.instrument, tuning: tab.tuning.midiNotes, capo: tab.capo,
    bars: tab.bars.map((bar, index) => ({
      end_sec: boundaries[index + 1]! - start, beats: bar.beats ?? 4,
      unit: bar.beatType ?? 4, steps: bar.stepsPerBar,
    })),
  };
  const response = await fetch(`${status.apiUrl}/transcription/suggest`, {
    method: 'POST', signal, redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'audio/wav', 'X-Tab-Grid': JSON.stringify(grid) },
    body: selectionWav(buffer, start, end),
  });
  if (response.status === 404) throw new TranscriptionEngineUnavailable();
  if (!response.ok) throw new Error(`Transcription failed (${response.status})`);
  const suggestions = await response.json();
  signal.throwIfAborted();
  return suggestedBars(tab, suggestions);
}
