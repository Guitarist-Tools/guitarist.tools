import { describe, expect, it } from 'vitest';
import {
  canMoveFolder,
  clearNoteAtCursor,
  clearRange,
  cloneMeasure,
  countFolderContents,
  countNotesInRange,
  createBlankTabDocument,
  createDefaultTabLibrary,
  deleteFolderCascade,
  deleteMeasure,
  duplicateMeasure,
  getFolderBreadcrumbs,
  insertMeasureAfter,
  isFolderDescendant,
  isStepInSelection,
  moveCursor,
  moveFolderInLibrary,
  moveTabInLibrary,
  normalizeSelectionRange,
  pasteMeasureAfter,
  replaceMeasureWithCopy,
  setDurationAtCursor,
  setDurationForRange,
  setFretAtCursor,
  setRestAtCursor,
  summarizeSelection,
  toggleTechniqueAtCursor,
  toggleTechniqueForRange,
  toggleTieAtCursor,
  updateMeasureMeta,
} from './tabBuilder';

describe('tabBuilder domain operations & nested folder tree', () => {
  it('enters a sixteenth rest in an eighth-note grid without moving the preceding note', () => {
    const doc = createBlankTabDocument();
    const coarseGrid = updateMeasureMeta(doc.bars, 0, { beats: 2, stepsPerBeat: 2 });
    const withNote = setFretAtCursor(coarseGrid, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 4);
    const withRest = setRestAtCursor(withNote, { barIndex: 0, stepInBar: 1, stringIndex: 5 }, '1/16');
    expect(withRest[0]?.stepsPerBar).toBe(8);
    expect(withRest[0]?.columns[0]?.notes[0]).toMatchObject({ fret: 4, durationSteps: 2 });
    expect(withRest[0]?.columns[2]?.restDurationSteps).toBe(1);
    expect(clearNoteAtCursor(withRest, { barIndex: 0, stepInBar: 2, stringIndex: 5 })[0]?.columns[2]?.restDurationSteps)
      .toBeUndefined();
  });

  it('adds polyphonic frets, toggles techniques/ties/durations, and clears notes cleanly', () => {
    const doc = createBlankTabDocument('Test Riff', null, 140);
    // Low E open + A-2 power chord at bar 0, step 0
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 }, 2, '1/8');
    expect(bars[0]!.columns[0]!.notes).toHaveLength(2);
    expect(bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(47); // A-2 = B2
    expect(bars[0]!.columns[0]!.notes[1]!.midiNote).toBe(40); // E-0 = E2

    // Toggle palm mute across struck column
    bars = toggleTechniqueAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 'pm');
    expect(bars[0]!.columns[0]!.isPalmMuted).toBe(true);
    expect(bars[0]!.columns[0]!.notes.every((n) => n.technique === 'pm')).toBe(true);

    // Toggle bend on a single lead note + tie + quarter duration
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, 14, '1/4');
    bars = toggleTechniqueAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, 'b');
    bars = toggleTieAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 });
    bars = setDurationAtCursor(bars, { barIndex: 0, stepInBar: 4, stringIndex: 2 }, '1/2');
    const lead = bars[0]!.columns[4]!.notes[0]!;
    expect(lead.technique).toBe('b');
    expect(lead.tied).toBe(true);
    expect(lead.durationSteps).toBe(8);

    // Clear just string 4 while preserving string 5
    bars = clearNoteAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 4 });
    expect(bars[0]!.columns[0]!.notes.map((n) => n.stringIndex)).toEqual([5]);
  });

  it('inserts, duplicates, deletes, and updates measure time signature & grid cleanly', () => {
    const doc = createBlankTabDocument('Measures', null, 120);
    let bars = insertMeasureAfter(doc.bars, 0);
    expect(bars).toHaveLength(5);
    expect(bars.map((b) => b.barNumber)).toEqual([1, 2, 3, 4, 5]);

    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 5, '1/8');
    bars = duplicateMeasure(bars, 0);
    expect(bars).toHaveLength(6);
    expect(bars[1]!.columns[0]!.notes[0]!.fret).toBe(5);

    bars = updateMeasureMeta(bars, 0, { beats: 5, stepsPerBeat: 2, section: 'Odd Meter' });
    expect(bars[0]!.beats).toBe(5);
    expect(bars[0]!.stepsPerBar).toBe(10);
    expect(bars[0]!.section).toBe('Odd Meter');

    bars = deleteMeasure(bars, 1);
    expect(bars).toHaveLength(5);
  });

  it('wraps cursor navigation across bar boundaries and clamps strings 0..5', () => {
    const doc = createBlankTabDocument('Nav', null, 120);
    const next = moveCursor(doc.bars, { barIndex: 0, stepInBar: 15, stringIndex: 0 }, 1, -1);
    expect(next).toEqual({ barIndex: 1, stepInBar: 0, stringIndex: 0 });
    const prev = moveCursor(doc.bars, { barIndex: 1, stepInBar: 0, stringIndex: 5 }, -1, 1);
    expect(prev).toEqual({ barIndex: 0, stepInBar: 15, stringIndex: 5 });
  });

  it('builds nested folder breadcrumbs, prevents move cycles, and cascades folder deletion', () => {
    const lib = createDefaultTabLibrary();
    const crumbs = getFolderBreadcrumbs(lib.folders, 'folder-metal-sub');
    expect(crumbs.map((f) => f.name)).toEqual(['Riffs & Drills', 'Metal Gallops']);

    expect(isFolderDescendant(lib.folders, 'folder-metal-sub', 'folder-riffs')).toBe(true);
    expect(isFolderDescendant(lib.folders, 'folder-leads', 'folder-riffs')).toBe(false);

    const afterDelete = deleteFolderCascade(lib, 'folder-riffs');
    expect(afterDelete.folders.map((f) => f.id)).toEqual(['folder-songs', 'folder-leads']);
    expect(afterDelete.tabs.map((t) => t.id)).toEqual(['starter-tab-blues']);
  });

  it('normalizes sequential drag ranges and applies batch duration, palm mute, and clear across bars', () => {
    const doc = createBlankTabDocument('Batch Test', null, 140);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 12, stringIndex: 5 }, 0, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 14, stringIndex: 5 }, 0, '1/8');
    bars = setFretAtCursor(bars, { barIndex: 1, stepInBar: 0, stringIndex: 5 }, 3, '1/8');

    // Drag backwards from bar 1 step 2 to bar 0 step 12
    const range = normalizeSelectionRange(
      { barIndex: 1, stepInBar: 2 },
      { barIndex: 0, stepInBar: 12 },
    );
    expect(range).toEqual({ startBar: 0, startStep: 12, endBar: 1, endStep: 2 });
    expect(isStepInSelection(0, 14, range)).toBe(true);
    expect(isStepInSelection(1, 0, range)).toBe(true);
    expect(isStepInSelection(0, 11, range)).toBe(false);
    expect(countNotesInRange(bars, range)).toBe(3);

    // Batch set to 1/16th notes
    bars = setDurationForRange(bars, range, '1/16');
    expect(bars[0]!.columns[12]!.notes[0]!.durationSteps).toBe(1);
    expect(bars[1]!.columns[0]!.notes[0]!.durationSteps).toBe(1);
    expect(summarizeSelection(bars, range).uniformDuration).toBe('1/16');

    // Batch toggle palm mute ON, then toggle OFF
    bars = toggleTechniqueForRange(bars, range, 'pm');
    expect(bars[0]!.columns[12]!.isPalmMuted).toBe(true);
    expect(bars[0]!.columns[14]!.notes[0]!.technique).toBe('pm');
    expect(bars[1]!.columns[0]!.notes[0]!.technique).toBe('pm');
    expect(summarizeSelection(bars, range).allPalmMuted).toBe(true);

    bars = toggleTechniqueForRange(bars, range, 'pm');
    expect(bars[0]!.columns[12]!.isPalmMuted).toBe(false);
    expect(bars[1]!.columns[0]!.notes[0]!.technique).toBeUndefined();
    expect(summarizeSelection(bars, range).allPalmMuted).toBe(false);

    // Batch clear
    bars = clearRange(bars, range);
    expect(countNotesInRange(bars, range)).toBe(0);
  });

  it('nests folders via drag-and-drop while preventing cycles, moves tabs, and counts folder contents', () => {
    const lib = createDefaultTabLibrary();
    expect(countFolderContents(lib, 'folder-riffs')).toEqual({ subfolderCount: 1, tabCount: 1 });

    // Valid nesting: move "Blues & Leads" inside "Riffs & Drills"
    expect(canMoveFolder(lib.folders, 'folder-leads', 'folder-riffs')).toBe(true);
    const nested = moveFolderInLibrary(lib, 'folder-leads', 'folder-riffs');
    expect(nested.folders.find((f) => f.id === 'folder-leads')?.parentId).toBe('folder-riffs');

    // Invalid cycle: cannot move "Riffs & Drills" inside its own child "Metal Gallops" or itself
    expect(canMoveFolder(nested.folders, 'folder-riffs', 'folder-metal-sub')).toBe(false);
    expect(canMoveFolder(nested.folders, 'folder-riffs', 'folder-riffs')).toBe(false);
    expect(moveFolderInLibrary(nested, 'folder-riffs', 'folder-metal-sub')).toBe(nested);

    // Move a nested folder back out to root (null)
    const promoted = moveFolderInLibrary(nested, 'folder-metal-sub', null);
    expect(promoted.folders.find((f) => f.id === 'folder-metal-sub')?.parentId).toBeNull();

    // Move a tab into another folder
    const movedTab = moveTabInLibrary(promoted, 'starter-tab-blues', 'folder-metal-sub');
    expect(movedTab.tabs.find((t) => t.id === 'starter-tab-blues')?.folderId).toBe('folder-metal-sub');
  });

  it('clones, pastes after, and replaces measures cleanly with fresh bar indexing', () => {
    const doc = createBlankTabDocument('Copy/Paste Bar', null, 130);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 7, '1/8');
    bars = updateMeasureMeta(bars, 0, { section: 'Main Riff' });
    const copied = cloneMeasure(bars[0]!, false);

    const pasted = pasteMeasureAfter(bars, 1, copied);
    expect(pasted.length).toBe(bars.length + 1);
    expect(pasted[2]?.barNumber).toBe(3);
    expect(pasted[2]?.columns[0]?.notes[0]?.fret).toBe(7);
    expect(pasted[2]?.section).toBeUndefined();

    const replaced = replaceMeasureWithCopy(pasted, 1, copied);
    expect(replaced[1]?.columns[0]?.notes[0]?.fret).toBe(7);
  });
});
