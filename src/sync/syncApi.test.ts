import { describe, expect, it } from 'vitest';
import { generateQrMatrix } from './qrCodeSvg';
import { formatSyncSummary } from './syncApi';

describe('device sync utilities', () => {
  it('generates a valid square QR matrix with finder patterns for pairing URIs', () => {
    const uri = 'gt-pair://192.168.1.42:54321?pin=482917';
    const matrix = generateQrMatrix(uri);
    expect(matrix).not.toBeNull();
    expect(matrix!.length).toBeGreaterThanOrEqual(25);
    expect(matrix!.every((row) => row.length === matrix!.length)).toBe(true);
    // Top-left 7x7 finder outer ring must be dark modules
    expect(matrix![0]![0]).toBe(true);
    expect(matrix![0]![6]).toBe(true);
    expect(matrix![6]![0]).toBe(true);
    expect(matrix![3]![3]).toBe(true);
  });

  it('formats two-way sync summaries cleanly', () => {
    expect(
      formatSyncSummary({
        addedActivities: 5,
        totalActivities: 20,
        addedBpmLogs: 2,
        addedSessions: 1,
        addedWorkouts: 1,
        addedTabs: 3,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 2,
      }),
    ).toBe('+5 stats · +1 routines · +3 tabs · +2 chords');

    expect(
      formatSyncSummary({
        addedActivities: 0,
        totalActivities: 10,
        addedBpmLogs: 0,
        addedSessions: 0,
        addedWorkouts: 0,
        addedTabs: 0,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 0,
      }),
    ).toBe('Everything already up to date');
  });
});
