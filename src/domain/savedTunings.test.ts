import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData, serializePracticeMetadata } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { switchInstrumentWorkspace } from './modes/workspace';
import { customTabToPdfDocument, tabTrackToPdfDocument, uploadedSongToPdfDocument } from './pdf/types';
import {
  applySavedTunings,
  MAX_SAVED_TUNINGS,
  MAX_SAVED_TUNING_ID_LENGTH,
  MAX_SAVED_TUNING_NAME_LENGTH,
  mergePendingSavedTunings,
  normalizeSavedTunings,
  resizeDraftTuning,
  savedTuningNameTaken,
  type SavedTuning,
} from './savedTunings';
import { createBlankTabDocument, setFretAtCursor } from './tabBuilder';
import {
  formatTuningShortName,
  formatTuningSummary,
  getTuningConfigByPresetId,
  inferTuningInstrument,
  MIN_OPEN_STRING_MIDI,
  setTuningStringMidi,
} from './tuning';

const seven: SavedTuning = {
  id: 'tuning-seven',
  name: 'Low F',
  tuning: {
    stringCount: 7, presetId: 'custom',
    midiNotes: getTuningConfigByPresetId('8-f-standard')!.midiNotes.slice(1),
  },
};

describe('saved tunings', () => {
  it('stamps only changed presets, advances past peer clocks and backs up deletions', () => {
    const data = { ...createInitialPracticeData(), savedTunings: [seven] };
    const second = { id: 'two', name: 'Lower', tuning: setTuningStringMidi(seven.tuning, 6, 28) };
    const added = applySavedTunings(data, [seven, second], 1_000);
    expect(added.savedTunings).toEqual([seven, { ...second, updatedAtIso: new Date(1_000).toISOString() }]);
    const renamed = applySavedTunings(added, [seven, { ...second, name: 'Low' }], 500);
    expect(renamed.savedTunings?.[1]?.updatedAtIso).toBe(new Date(1_001).toISOString());
    const removed = applySavedTunings(renamed, [{ ...seven, name: 'First' }], 500);
    expect(removed.deletedSavedTuningIds).toEqual({ two: new Date(1_002).toISOString() });
    const backup = parseBackup(serializeBackup(removed), createInitialPracticeData());
    if (!backup.ok) throw new Error(backup.error);
    expect(backup.data.savedTunings).toEqual(removed.savedTunings);
    expect(backup.data.deletedSavedTuningIds).toEqual(removed.deletedSavedTuningIds);
  });

  it('preserves unsaved edits and deletions on sync reload without reviving stale rows', () => {
    const original = applySavedTunings(createInitialPracticeData(), [seven], 1_000);
    const changed = applySavedTunings(original, [{ ...seven, tuning: setTuningStringMidi(seven.tuning, 6, 28) }], 2_000);
    const removed = applySavedTunings(original, [], 2_000);
    expect(mergePendingSavedTunings(original, changed).savedTunings).toEqual(changed.savedTunings);
    expect(mergePendingSavedTunings(changed, original)).toBe(changed);
    expect(mergePendingSavedTunings(changed, removed).savedTunings).toEqual([]);
    expect(mergePendingSavedTunings(removed, changed)).toBe(removed);
    expect(mergePendingSavedTunings(removed, applySavedTunings(removed, [seven], 500)).savedTunings)
      .toEqual([{ ...seven, updatedAtIso: new Date(2_001).toISOString() }]);
  });

  it('keeps independently added presets with the same name but different pitches on reload', () => {
    const disk = applySavedTunings(createInitialPracticeData(), [seven], 1_000);
    const other = { ...seven, id: 'other', tuning: setTuningStringMidi(seven.tuning, 6, 28) };
    const pending = applySavedTunings(createInitialPracticeData(), [other], 2_000);
    expect(mergePendingSavedTunings(disk, pending).savedTunings?.map(row => row.name)).toEqual(['Low F', 'Low F (2)']);
    const hydrated = normalizePracticeData({ ...disk, savedTunings: [seven, { ...other, name: 'Low Ｆ' }] });
    expect(hydrated.savedTunings?.map(row => row.name)).toEqual(['Low F', 'Low Ｆ (2)']);
  });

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

  it('keeps low guitar and bass custom presets distinct even when the name and all six pitches match', () => {
    const tuning = setTuningStringMidi(getTuningConfigByPresetId('6-bass-standard')!, 5, 22);
    const bass = { id: 'bass', name: 'Low', tuning };
    const guitar = { id: 'guitar', name: 'Low', tuning: { ...tuning, instrument: 'guitar', presetId: 'custom' } };
    const result = normalizeSavedTunings([guitar, bass]);
    expect(result).toEqual([guitar, bass]);
    expect(normalizeSavedTunings(result)).toEqual(result);
  });

  it('rejects saved entries whose pitches match any built-in guitar or bass preset', () => {
    const standardE = getTuningConfigByPresetId('6-standard')!;
    const dropD = getTuningConfigByPresetId('6-drop-d')!;
    const bass6 = getTuningConfigByPresetId('6-bass-standard')!;
    const result = normalizeSavedTunings([
      { id: 'builtin-e', name: 'My Standard', tuning: { ...standardE, presetId: 'custom' } },
      { id: 'builtin-d', name: 'My Drop D', tuning: dropD },
      { id: 'builtin-bass', name: 'My Bass', tuning: { ...bass6, presetId: 'custom' } },
      seven,
    ]);
    expect(result).toEqual([seven]);
  });

  it('loads legacy settings and discards malformed entries, oversized IDs, and entries past the cap', () => {
    expect(normalizePracticeData({ version: 2 }).savedTunings).toEqual([]);
    expect(normalizeSavedTunings('bad')).toEqual([]);
    expect(normalizeSavedTunings([
      null,
      [],
      'str',
      {},
      { ...seven, id: '' },
      { ...seven, id: 'i'.repeat(MAX_SAVED_TUNING_ID_LENGTH + 1) },
      { ...seven, name: ' ' },
      { ...seven, name: 'x'.repeat(MAX_SAVED_TUNING_NAME_LENGTH + 1) },
      { ...seven, tuning: [] },
      { ...seven, tuning: 'bad' },
      { ...seven, tuning: { ...seven.tuning, instrument: 'bass' } },
      { ...seven, tuning: { ...seven.tuning, stringCount: 6 } },
      ...[20, 77, 50.5, '58', null].map(value => ({
        ...seven, tuning: { ...seven.tuning, midiNotes: [value, 54, 49, 44, 39, 34, 29] },
      })),
      seven,
    ])).toEqual([seven]);

    const many = Array.from({ length: MAX_SAVED_TUNINGS + 15 }, (_, idx) => ({
      id: `custom-${idx}`,
      name: `Custom ${idx}`,
      tuning: {
        stringCount: 7 as const,
        presetId: 'custom',
        midiNotes: [60 + (idx % 12), 54, 49, 44, 39, 34, 21 + Math.floor(idx / 12)],
      },
    }));
    expect(normalizeSavedTunings(many)).toHaveLength(MAX_SAVED_TUNINGS);
  });

  it('preserves edited high strings across 8 -> 7 -> 8 switches and keeps appended low strings below the lowest pitch', () => {
    const edited8 = setTuningStringMidi(getTuningConfigByPresetId('8-f-standard')!, 0, 64);
    const down7 = resizeDraftTuning(edited8, [], 7, 'guitar');
    expect(down7.tuning.midiNotes).toEqual([58, 54, 49, 44, 39, 34, 29]);
    const back8 = resizeDraftTuning(down7.tuning, down7.trimmedHighPitches, 8, 'guitar');
    expect(back8.tuning.midiNotes).toEqual([64, 58, 54, 49, 44, 39, 34, 29]);

    const from6 = getTuningConfigByPresetId('6-standard')!;
    const up8 = resizeDraftTuning(from6, [], 8, 'guitar');
    const then7 = resizeDraftTuning(up8.tuning, up8.trimmedHighPitches, 7, 'guitar');
    const backTo8 = resizeDraftTuning(then7.tuning, then7.trimmedHighPitches, 8, 'guitar');
    expect(backTo8.tuning.midiNotes[0]).toBe(64);

    const lowFTo8 = resizeDraftTuning(seven.tuning, [], 8, 'guitar');
    expect(lowFTo8.tuning.midiNotes).toEqual([58, 54, 49, 44, 39, 34, 29, 24]);

    const nearFloor = { ...seven.tuning, midiNotes: [58, 54, 49, 44, 39, 34, 22] };
    const clamped8 = resizeDraftTuning(nearFloor, [], 8, 'guitar');
    expect(clamped8.tuning.midiNotes[7]).toBe(MIN_OPEN_STRING_MIDI);
  });

  it('uses saved tuning names in PDF documents built from tracks, uploaded songs, and custom tabs', () => {
    const doc = createBlankTabDocument('Low F riff', null, 110, seven.tuning);
    const pdfFromCustom = customTabToPdfDocument(doc, [seven]);
    expect(pdfFromCustom.tuning).toMatch(/^Low F \(F /);
    expect(pdfFromCustom.tracks[0]?.tuning).toMatch(/^Low F \(F /);

    const track = {
      id: 'trk-1',
      name: 'Rhythm',
      role: 'rhythm' as const,
      bpm: 110,
      tuning: seven.tuning,
      bars: doc.bars,
      rawAscii: '',
    };
    const pdfFromTrack = tabTrackToPdfDocument(track, { title: 'Song' }, [seven]);
    expect(pdfFromTrack.tuning).toMatch(/^Low F \(F /);
    expect(pdfFromTrack.tracks[0]?.tuning).toMatch(/^Low F \(F /);

    const uploaded = {
      id: 'song-1',
      title: 'Song',
      artist: 'Artist',
      bpm: 110,
      tracks: [track],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const pdfFromSong = uploadedSongToPdfDocument(uploaded, [seven]);
    expect(pdfFromSong.tuning).toMatch(/^Low F \(F /);
    expect(pdfFromSong.tracks[0]?.tuning).toMatch(/^Low F \(F /);
  });
});
