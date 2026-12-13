import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newStudy, validateMaterial } from '../domain/studies';
import { blankTab } from '../domain/studyTab';
import { setDurationAtCursor } from '../domain/tabBuilder';
import { fillGaps } from '../domain/transcription';
import { getTracksEngineStatus, startTracksEngine } from './tracksApi';
import { canSuggestTab, suggestTab, TranscriptionEngineUnavailable } from './transcriptionExtractor';

vi.mock('./tracksApi', () => ({ getTracksEngineStatus: vi.fn(), startTracksEngine: vi.fn() }));

const engine = {
  apiUrl: 'http://127.0.0.1:8200/api', running: true, pythonReady: true, ffmpegReady: true,
  pythonPath: null, engineDir: null, storageDir: '', modelsCacheDir: '', isSettingUp: false, error: null,
};

function selection() {
  const study = newStudy('bass');
  study.meters = [{ beats: 7, unit: 8, groups: [3, 2, 2] }, { beats: 3, unit: 4, groups: [3] }];
  const tab = blankTab(study, 'Private title');
  tab.capo = 2;
  tab.bars[0]!.columns[0]!.notes = [{ stringIndex: 3, fret: 3, midiNote: 31 }];
  const sampleRate = 44_100;
  const left = new Float32Array(4 * sampleRate).fill(-1).fill(1, sampleRate, 3 * sampleRate);
  const right = new Float32Array(4 * sampleRate);
  const audio = {
    duration: 4, numberOfChannels: 2, sampleRate, length: left.length,
    getChannelData: (channel: number) => channel === 0 ? left : right,
  } as AudioBuffer;
  return { audio, tab, signal: new AbortController().signal };
}

const response = [
  { index: 0, stepsPerBar: 14, columns: [
    { stepInBar: 2, notes: [{ stringIndex: 3, fret: 2, midiNote: 32, durationSteps: 8 }] },
    { stepInBar: 5, notes: [{ stringIndex: 3, fret: 4, midiNote: 34, durationSteps: 2 }] },
  ] },
  { index: 1, stepsPerBar: 12, columns: [] },
];

describe('desktop transcription suggestions', () => {
  const fetchClip = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('fetch', fetchClip);
    vi.mocked(getTracksEngineStatus).mockResolvedValue(engine);
    fetchClip.mockImplementation(async () => Response.json(response));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('sends only the selected mono audio and relative grid, preserving manual notes in the input', async () => {
    const { audio, tab, signal } = selection();
    const original = structuredClone(tab);
    vi.mocked(getTracksEngineStatus).mockResolvedValue({ ...engine, running: false });
    vi.mocked(startTracksEngine).mockResolvedValue(engine);
    const bars = await suggestTab(audio, tab, [1, 2.25, 3], signal);
    expect(startTracksEngine).toHaveBeenCalledOnce();
    const [url, options] = fetchClip.mock.calls[0]!;
    expect(url).toBe(engine.apiUrl + '/transcription/suggest');
    expect(options).toMatchObject({ method: 'POST', signal, redirect: 'error' });
    const headers = new Headers(options?.headers);
    expect(JSON.parse(headers.get('X-Tab-Grid')!)).toEqual({
      capo: 2, instrument: 'bass', tuning: [43, 38, 33, 28],
      bars: [{ end_sec: 1.25, beats: 7, unit: 8, steps: 14 }, { end_sec: 2, beats: 3, unit: 4, steps: 12 }],
    });
    const wav = await (options!.body as Blob).arrayBuffer();
    expect(wav.byteLength).toBe(44 + 2 * 2 * 22_050);
    expect(new DataView(wav).getUint32(24, true)).toBe(22_050);
    expect(new Int16Array(wav, 44).every(n => n === 16384)).toBe(true);
    expect(tab).toEqual(original);
    expect(validateMaterial({ ...tab, bars })).toBe(true);
    expect(bars[0]).toMatchObject({ index: 0, beats: 7, beatType: 8, stepsPerBar: 14 });
    expect(bars[0]!.columns[0]).toMatchObject({ restDurationSteps: 2, notes: [] });
    expect(bars[0]!.columns[2]!.notes[0]).toMatchObject({ fret: 2, midiNote: 30, durationSteps: 3 });
    expect(bars[0]!.columns[7]!.restDurationSteps).toBe(7);
    expect(bars[1]!.columns[0]!.restDurationSteps).toBe(12);
  });

  it('pads the short tail of a relinked recording', async () => {
    const { audio, tab, signal } = selection();
    await suggestTab(audio, tab, [2, 3, 4.04], signal);
    const wav = await (fetchClip.mock.calls[0]![1]!.body as Blob).arrayBuffer();
    expect(new Int16Array(wav, 44).slice(-880).every(n => n === 0)).toBe(true);
  });

  it('carries a sustained note across a meter change, preserving other attacks and capo pitch', async () => {
    const { audio, tab, signal } = selection();
    fetchClip.mockResolvedValueOnce(Response.json([
      { index: 0, stepsPerBar: 14, columns: [
        { stepInBar: 12, notes: [{ stringIndex: 3, fret: 2, midiNote: 32, durationSteps: 12 }] },
      ] },
      { index: 1, stepsPerBar: 12, columns: [
        { stepInBar: 0, notes: [{ stringIndex: 2, fret: 0, midiNote: 35, durationSteps: 3 }] },
      ] },
    ]));
    const draft = await suggestTab(audio, tab, [1, 2.25, 3], signal);
    const merged = fillGaps(tab, draft);
    for (const bars of [draft, merged.bars]) {
      expect(bars[0]!.columns[12]!.notes).toMatchObject([{ fret: 2, midiNote: 30, durationSteps: 2 }]);
      expect(bars[1]!.columns[0]!.notes).toMatchObject([
        { stringIndex: 2, fret: 0, midiNote: 33, durationSteps: 3 },
        { stringIndex: 3, fret: 2, midiNote: 30, durationSteps: 10, tied: true },
      ]);
      expect(bars[1]!.columns[10]!.restDurationSteps).toBe(2);
    }
    expect(validateMaterial(merged)).toBe(true);

    // Reject the attack and its dependent tie, while retaining the independent attack.
    tab.bars[0]!.columns[12]!.restDurationSteps = 2;
    const protectedTab = fillGaps(tab, draft);
    expect(protectedTab.bars[0]).toBe(tab.bars[0]);
    expect(protectedTab.bars[1]!.columns[0]!.notes).toMatchObject([{ stringIndex: 2 }]);
  });

  it('stops continuations at same-string reattacks and authored rests', async () => {
    const { audio, tab, signal } = selection();
    const attack = { stringIndex: 3, fret: 2, midiNote: 32, durationSteps: 8 };
    for (const stepInBar of [0, 4]) {
      fetchClip.mockResolvedValueOnce(Response.json([
        { index: 0, stepsPerBar: 14, columns: [{ stepInBar: 13, notes: [attack] }] },
        { index: 1, stepsPerBar: 12, columns: [{ stepInBar, notes: [{ ...attack, durationSteps: 2 }] }] },
      ]));
      const bars = await suggestTab(audio, tab, [1, 2.25, 3], signal);
      const notes = bars[1]!.columns[stepInBar]!.notes;
      expect(notes).toHaveLength(1);
      expect(notes[0]!.tied).toBeFalsy();
      if (stepInBar) {
        expect(bars[1]!.columns[0]!.notes).toMatchObject([{ tied: true, durationSteps: 4 }]);
        tab.bars[1]!.columns[2]!.restDurationSteps = 2;
        const accepted = fillGaps(tab, bars).bars[1]!.columns;
        expect(accepted[0]!.notes).toMatchObject([{ tied: true, durationSteps: 2 }]);
        expect(accepted[2]).toBe(tab.bars[1]!.columns[2]);
      }
    }
  });

  it('keeps a tie through a short measure and drops the entire chain when the attack is blocked', async () => {
    const { audio, signal } = selection();
    const study = newStudy('bass');
    study.meters = Array.from({ length: 3 }, () => ({ beats: 2, unit: 8, groups: [2] }));
    const tab = blankTab(study, 'Pickup');
    const note = { stringIndex: 3, fret: 2, midiNote: 30, durationSteps: 8 };
    fetchClip.mockResolvedValueOnce(Response.json([
      { index: 0, stepsPerBar: 4, columns: [{ stepInBar: 2, notes: [note] }] },
      { index: 1, stepsPerBar: 4, columns: [] },
      { index: 2, stepsPerBar: 4, columns: [] },
    ]));
    const draft = await suggestTab(audio, tab, [0, 0.5, 1, 1.5], signal);
    const accepted = fillGaps(tab, draft);
    expect(accepted.bars.flatMap(b => b.columns.flatMap(c => c.notes))).toMatchObject([
      { durationSteps: 2 }, { tied: true, durationSteps: 4 }, { tied: true, durationSteps: 2 },
    ]);
    tab.bars[0]!.columns[0]!.notes = [{ ...note, durationSteps: 4 }];
    expect(fillGaps(tab, draft)).toEqual(tab);
  });

  it('moves generated rests out of a lengthened note without overwriting authored content', async () => {
    const { audio, tab, signal } = selection();
    const draft = await suggestTab(audio, tab, [1, 2.25, 3], signal);
    const corrected = setDurationAtCursor(draft, { barIndex: 0, stepInBar: 5, stringIndex: 3 }, '1/4');
    expect(corrected[0]!.columns[5]!.notes[0]!.durationSteps).toBe(4);
    expect(corrected[0]!.columns[7]!.restDurationSteps).toBeUndefined();
    expect(corrected[0]!.columns[9]!.restDurationSteps).toBe(1);
    expect(corrected[0]!.columns[10]!.restDurationSteps).toBe(4);
    const merged = fillGaps(tab, corrected).bars[0]!.columns;
    expect(merged[5]!.notes[0]!.durationSteps).toBe(4);
    expect(merged[7]!.restDurationSteps).toBeUndefined();
    expect(merged[9]!.restDurationSteps).toBe(1);
    expect(merged[10]!.restDurationSteps).toBe(4);
    tab.bars[0]!.columns[8]!.restDurationSteps = 2;
    const protectedTab = fillGaps(tab, corrected).bars[0]!.columns;
    expect(protectedTab[5]!.notes[0]!.durationSteps).toBe(3);
    expect(protectedTab[8]).toBe(tab.bars[0]!.columns[8]);
    expect(protectedTab[10]!.restDurationSteps).toBe(4);
  });

  it('never sends audio to a non-local endpoint, an unconfigured engine or the web', async () => {
    const { audio, tab, signal } = selection();
    for (const status of [{ ...engine, apiUrl: 'https://example.invalid/api' }, { ...engine, running: false, pythonReady: false }]) {
      vi.mocked(getTracksEngineStatus).mockResolvedValue(status);
      await expect(suggestTab(audio, tab, [1, 2, 3], signal)).rejects.toBeInstanceOf(TranscriptionEngineUnavailable);
    }
    vi.stubGlobal('window', {});
    expect(canSuggestTab()).toBe(false);
    await expect(suggestTab(audio, tab, [1, 2, 3], signal)).rejects.toBeInstanceOf(TranscriptionEngineUnavailable);
    expect(startTracksEngine).not.toHaveBeenCalled();
    expect(fetchClip).not.toHaveBeenCalled();
  });

  it('rejects bad anchors, cancellation and unexpected pitches', async () => {
    const { audio, tab, signal } = selection();
    for (const times of [[1, 1, 2], [1, 2], [0, NaN, 4], [1, 3, 4.1]]) {
      await expect(suggestTab(audio, tab, times, signal)).rejects.toThrow(RangeError);
    }
    const controller = new AbortController();
    const canceled = suggestTab(audio, tab, [1, 2, 3], controller.signal);
    controller.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchClip).not.toHaveBeenCalled();
    const invalid = structuredClone(response);
    invalid[0]!.columns[0]!.notes[0]!.midiNote = 44;
    fetchClip.mockResolvedValueOnce(Response.json(invalid));
    await expect(suggestTab(audio, tab, [1, 2, 3], signal)).rejects.toThrow('pitch');
  });
});
