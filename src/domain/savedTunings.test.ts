import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData, serializePracticeMetadata } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { switchInstrumentWorkspace } from './modes/workspace';
import {
  MAX_SAVED_TUNING_NAME_LENGTH, normalizeSavedTunings, savedTuningNameTaken, type SavedTuning,
} from './savedTunings';
import { createBlankTabDocument, setFretAtCursor } from './tabBuilder';
import { formatTuningShortName, formatTuningSummary, getTuningConfigByPresetId, inferTuningInstrument, setTuningStringMidi } from './tuning';

const seven: SavedTuning = {
  id: 'tuning-seven',
  name: 'Low F',
  tuning: {
    stringCount: 7, presetId: 'custom',
    midiNotes: getTuningConfigByPresetId('8-f-standard')!.midiNotes.slice(1),
  },
};

describe('saved tunings', () => {
  it('round-trips F standard without the high Eb through practice storage, workspaces and JSON backups', () => {
    const data = { ...createInitialPracticeData(), guitarTuning: seven.tuning, savedTunings: [seven] };
    const fromDisk = normalizePracticeData(JSON.parse(serializePracticeMetadata(data)));
    expect(fromDisk.savedTunings).toEqual([seven]);
    expect(fromDisk.savedTunings![0]!.tuning.midiNotes).toEqual([58, 54, 49, 44, 39, 34, 29]);

    const bass = switchInstrumentWorkspace(fromDisk, 'bass');
    const backup = parseBackup(serializeBackup(bass), createInitialPracticeData());
    if (!backup.ok) throw new Error(backup.error);
    expect(backup.data.savedTunings).toEqual([seven]);
    expect(inferTuningInstrument(backup.data.guitarTuning)).toBe('bass');
    expect(switchInstrumentWorkspace(backup.data, 'guitar').guitarTuning).toEqual(seven.tuning);
  });

  it('shows saved names for matching pitches only, including after a rename', () => {
    const other = setTuningStringMidi(seven.tuning, 6, 28);
    expect(formatTuningShortName(seven.tuning, [seven])).toBe('Low F');
    expect(formatTuningShortName(other, [seven])).toBe('7-String Custom');
    expect(formatTuningSummary(seven.tuning, [{ ...seven, name: 'Low F seven' }])).toMatch(/^Low F seven \(F /);
    expect(formatTuningShortName(seven.tuning, [])).toBe('7-String Custom');
  });

  it('leaves existing tabs playable after a preset changes or is deleted', () => {
    const doc = createBlankTabDocument('Low F riff', null, 110, seven.tuning);
    const cursor = { barIndex: 0, stepInBar: 0, stringIndex: 6 };
    doc.bars = setFretAtCursor(doc.bars, cursor, 0, '1/8', doc.tuning);
    const other = { ...seven, tuning: setTuningStringMidi(seven.tuning, 6, 28) };
    for (const savedTunings of [[other], []]) {
      const raw = serializeBackup({ ...createInitialPracticeData(), savedTunings }, { version: 1, tabs: [doc], folders: [] });
      const backup = parseBackup(raw, createInitialPracticeData());
      if (!backup.ok) throw new Error(backup.error);
      expect(backup.data.savedTunings).toEqual(savedTunings);
      const restored = backup.tabLibrary?.tabs[0];
      expect(restored?.tuning).toEqual(seven.tuning);
      expect(restored?.bars[0]?.columns[0]?.notes[0]).toMatchObject({ stringIndex: 6, midiNote: 29 });
    }
  });

  it('keeps the first valid ID, name and pitch layout for each instrument and string count', () => {
    const tuning = setTuningStringMidi(seven.tuning, 6, 28);
    const other = { id: 'other', name: 'Lower', tuning };
    const result = normalizeSavedTunings([
      { ...seven, name: ' Low F ', tuning: { ...seven.tuning, presetId: '7-standard' } },
      { ...other, id: seven.id }, { ...other, name: 'low f' }, { ...other, tuning: seven.tuning }, other,
    ]);
    expect(result).toEqual([seven, other]);
    expect(result[0]!.tuning.midiNotes).not.toBe(seven.tuning.midiNotes);
    expect(savedTuningNameTaken(result, ' LOW F ', tuning)).toBe(true);
    expect(savedTuningNameTaken(result, 'Low F', tuning, seven.id)).toBe(false);
    expect(savedTuningNameTaken(result, 'Low F', getTuningConfigByPresetId('8-f-standard')!)).toBe(false);
  });

  it('keeps low guitar and bass presets distinct even when the name and all six pitches match', () => {
    const tuning = getTuningConfigByPresetId('6-bass-standard')!;
    const bass = { id: 'bass', name: 'Low', tuning };
    const guitar = { id: 'guitar', name: 'Low', tuning: { ...tuning, instrument: 'guitar', presetId: 'custom' } };
    const result = normalizeSavedTunings([guitar, bass]);
    expect(result).toEqual([guitar, bass]);
    expect(normalizeSavedTunings(result)).toEqual(result);
  });

  it('loads legacy settings and discards malformed entries without changing the remaining pitches', () => {
    expect(normalizePracticeData({ version: 2 }).savedTunings).toEqual([]);
    expect(normalizeSavedTunings('bad')).toEqual([]);
    expect(normalizeSavedTunings([
      null, {}, { ...seven, id: '' }, { ...seven, name: ' ' },
      { ...seven, name: 'x'.repeat(MAX_SAVED_TUNING_NAME_LENGTH + 1) },
      { ...seven, tuning: { ...seven.tuning, instrument: 'bass' } },
      { ...seven, tuning: { ...seven.tuning, stringCount: 6 } },
      ...[20, 77, 50.5, '58', null].map(value => ({
        ...seven, tuning: { ...seven.tuning, midiNotes: [value, 54, 49, 44, 39, 34, 29] },
      })),
      seven,
    ])).toEqual([seven]);
  });
});
