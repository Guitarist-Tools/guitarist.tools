import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTuningConfigByPresetId } from '../../domain/tuning';
import { importTabPdf, MissingStripsError, parseTabResponse, transcribeVisionStripChunks } from '../pdfTabImporter';
import type { StripCheckpoint } from './stripCheckpoint';
import { OPENAI_TAB_MODEL, postTabAi } from './tabAiTransport';

vi.mock('./tabAiTransport', async importOriginal => ({
  ...await importOriginal<typeof import('./tabAiTransport')>(),
  postTabAi: vi.fn(),
}));

const post = vi.mocked(postTabAi);
const tuning = getTuningConfigByPresetId('7-drop-a')!;
const strip = { base64Png: 'AAAA', pageNumber: 1, label: 'p.1', omrContext: '7:0' };
const note = { s: 7, f: 0, t: 0, d: 2, k: null };
const score = JSON.stringify({ title: null, bars: [{ steps: 8, notes: [note], rests: null }] });
const transcribe = (signal?: AbortSignal) =>
  transcribeVisionStripChunks([strip], tuning, 'openai', vi.fn(), signal);

function replay(terminal: string, delta = score) {
  post.mockImplementationOnce(async (_provider, _model, _body, send) => {
    send('event: response.output_text.delta\r\nda');
    send('ta: ' + JSON.stringify({ type: 'response.output_text.delta', delta }) + '\r\n\r\n');
    if (terminal) send('data: ' + JSON.stringify({ type: terminal }));
    return 200;
  });
}

beforeEach(() => { post.mockReset(); });

describe('visual tab import', () => {
  it('sends one annotated PNG, local hints and a strict, nullable Responses schema', async () => {
    replay('response.completed');
    const { stitched } = await transcribe();
    expect(stitched.method).toBe('openai');
    expect(stitched.bars[0]?.columns[0]?.notes[0]).toMatchObject({ stringIndex: 6, midiNote: 33 });
    expect(post.mock.calls[0]?.[2]).toMatchObject({
      model: OPENAI_TAB_MODEL, stream: true, store: false,
      input: [{ role: 'user', content: [
        { type: 'input_text', text: expect.stringMatching(/Line 7 = A1[\s\S]+7:0/) },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
      ] }],
      text: { format: { type: 'json_schema', strict: true, schema: {
        type: 'object', additionalProperties: false, required: ['title', 'artist', 'bpm', 'bars'],
        properties: {
          title: { type: ['string', 'null'] },
          bars: { type: 'array', items: {
            additionalProperties: false, required: expect.arrayContaining(['notes', 'rests', 'steps']),
          } },
        },
      } } },
    });
  });

  it.each(['response.failed', 'response.incomplete', 'response.refusal.delta', 'response.refusal.done', 'error', ''])(
    'rejects even a playable prefix without a successful finish (%s)', async terminal => {
      replay(terminal);
      await expect(transcribe()).rejects.toThrow(/declined|finish|interrupted/);
    },
  );

  it.each([401, 429, 503])('never switches provider on HTTP %i', async status => {
    post.mockResolvedValueOnce(status);
    await expect(transcribe()).rejects.toThrow('OpenAI (' + status + ')');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe('openai');
  });

  it('does not send a cancelled strip', async () => {
    await expect(transcribe(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['openai', 'gemini'] as const)('never sends a PDF to %s when no renderer is available', async provider => {
    const pdf = new File(['%PDF'], 'unreadable.pdf', { type: 'application/pdf' });
    await expect(importTabPdf(pdf, { provider, forceAi: true })).rejects.toThrow('Could not render');
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['openai', 'gemini'] as const)('never recovers a truncated live %s score', provider => {
    expect(() => parseTabResponse(score.slice(0, -1), 'model', tuning, false, provider, true))
      .toThrow('incomplete score');
  });

  it('buffers multi-line SSE data frames until the blank-line event separator', async () => {
    const prettyEvent = JSON.stringify({ type: 'response.output_text.delta', delta: score }, null, 2);
    const multiLineFrame = prettyEvent.split('\n').map(line => `data: ${line}`).join('\n') + '\n\n';
    post.mockImplementationOnce(async (_provider, _model, _body, send) => {
      send(multiLineFrame);
      send(`data: ${JSON.stringify({ type: 'response.completed' })}\n\n`);
      return 200;
    });
    const { stitched } = await transcribe();
    expect(stitched.bars).toHaveLength(1);
    expect(stitched.bars[0]?.columns[0]?.notes[0]).toMatchObject({ stringIndex: 6, midiNote: 33 });
  });

  it('rejects malformed bar/note/rest shapes cleanly and ignores non-string metadata', () => {
    const nonStringMeta = parseTabResponse(
      JSON.stringify({ title: 123, artist: ['band'], bars: [{ steps: 8, notes: [note] }] }),
      'model',
      tuning,
    );
    expect(nonStringMeta.title).toBeUndefined();
    expect(nonStringMeta.artist).toBeUndefined();

    for (const malformed of [
      { bars: [null] },
      { bars: [{ steps: 8, notes: 'not-an-array' }] },
      { bars: [{ steps: 8, notes: [null] }] },
      { bars: [{ steps: 8, rests: 'not-an-array', notes: [] }] },
      { bars: [{ steps: 8, rests: [null], notes: [] }] },
    ]) {
      expect(() => parseTabResponse(JSON.stringify(malformed), 'model', tuning)).toThrow(/Invalid/);
    }
  });

  it.each([
    { notes: [note, note] }, { notes: [{ ...note, s: 8 }] }, { notes: [{ ...note, f: 25 }] },
    { notes: [{ ...note, t: 8 }] }, { notes: [{ ...note, d: 9 }] },
    { notes: [note], rests: [{ t: 7, d: 2 }] },
  ])('rejects invalid string, fret or rhythm before conversion (%j)', bar => {
    expect(() => parseTabResponse(JSON.stringify({ bars: [{ steps: 8, ...bar }] }), 'model', tuning))
      .toThrow(/Invalid/);
  });
});

describe('multi-strip recovery', () => {
  const strips = [1, 2, 3].map(pageNumber => ({ ...strip, pageNumber, label: 'p.' + pageNumber }));
  const invalid = JSON.stringify({ bars: [{ steps: 8, notes: [note, note] }] });
  function session() {
    let previous: StripCheckpoint | undefined;
    const save = vi.fn(async (snapshot: StripCheckpoint) => { previous = snapshot; });
    return {
      save,
      run: (only?: number, signal?: AbortSignal, provider: 'openai' | 'gemini' = 'openai') =>
        transcribeVisionStripChunks(strips, tuning, provider, vi.fn(), signal, { previous, only, save }),
    };
  }

  it('retries strip 6 of 42 exactly once without sending the other 41 again', async () => {
    const scorePages = Array.from({ length: 42 }, (_, i) => ({ ...strip, label: 'Strip ' + (i + 1) }));
    const seven = getTuningConfigByPresetId('8-f-standard')!.midiNotes.slice(1);
    const lowF = { ...tuning, presetId: 'custom', midiNotes: seven };
    for (let i = 0; i < 42; i++) replay('response.completed', i === 5 ? invalid : score);
    let previous: StripCheckpoint | undefined;
    const run = () => transcribeVisionStripChunks(scorePages, lowF, 'openai', vi.fn(), undefined, {
      previous, save: async snapshot => { previous = snapshot; },
    });
    await expect(run()).rejects.toBeInstanceOf(MissingStripsError);
    expect(Object.keys(previous!.completed)).toHaveLength(41);
    expect(Object.keys(previous!.failures)).toEqual(['5']);
    replay('response.completed');
    const { stitched } = await run();
    expect(post).toHaveBeenCalledTimes(43);
    expect(JSON.stringify(post.mock.calls[42]![2])).toContain('STRIP 6 of 42');
    expect(stitched.bars).toHaveLength(42);
    expect(stitched.bars.every(bar => bar.columns[0]?.notes[0]?.midiNote === 29)).toBe(true);
  });

  it('keeps the strips around a gap, resets context and retries just the failed passage with another provider', async () => {
    const { save, run } = session();
    replay('response.completed');
    replay('response.completed', invalid);
    replay('response.completed', JSON.stringify({ bars: [
      { steps: 8, notes: [] }, { steps: 8, notes: [{ ...note, f: 5 }] },
    ] }));
    await expect(run()).rejects.toBeInstanceOf(MissingStripsError);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save.mock.calls[2]![0].failures[1]).toContain('Two notes');
    expect(JSON.stringify(post.mock.calls[1]![2])).toContain('PRECEDING STRIP');
    expect(JSON.stringify(post.mock.calls[2]![2])).not.toContain('PRECEDING STRIP');
    post.mockImplementationOnce(async (_provider, _model, _body, send) => {
      const text = JSON.stringify({ bars: [{ steps: 8, notes: [{ ...note, f: 3 }] }] });
      send('data: ' + JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }));
      return 200;
    });
    const { stitched } = await run(undefined, undefined, 'gemini');
    expect(post).toHaveBeenCalledTimes(4);
    expect(post.mock.calls[3]![0]).toBe('gemini');
    expect(JSON.stringify(post.mock.calls[3]![2])).toContain('STRIP 2 of 3');
    expect(JSON.stringify(post.mock.calls[3]![2])).toContain('PRECEDING STRIP');
    expect(stitched.bars.map(b => b.columns[0]?.notes[0]?.fret)).toEqual([0, 3, undefined, 5]);
    expect(stitched.bars.map(b => b.index)).toEqual([0, 1, 2, 3]);
  });

  it('retains a leading rest after failed strip one and allows individual repairs without losing other gaps', async () => {
    const { save, run } = session();
    replay('response.completed', invalid);
    replay('response.completed', JSON.stringify({ bars: [{ steps: 8, notes: [] }] }));
    replay('response.completed', invalid);
    await expect(run()).rejects.toBeInstanceOf(MissingStripsError);
    replay('response.completed', JSON.stringify({ bars: [{ steps: 8, notes: [{ ...note, tie: true }] }] }));
    await expect(run(2)).rejects.toBeInstanceOf(MissingStripsError);
    expect(Object.keys(save.mock.calls.at(-1)![0].failures)).toEqual(['0']);
    replay('response.completed');
    const { stitched } = await run(0);
    expect(stitched.bars).toHaveLength(3);
    expect(stitched.reviewJoins).toEqual([3]);
    expect(post).toHaveBeenCalledTimes(5);
  });

  it.each([401, 429, 503])('pauses on HTTP %s and resumes without repeating completed work', async status => {
    const { run } = session();
    replay('response.completed');
    post.mockResolvedValueOnce(status);
    await expect(run()).rejects.toThrow('OpenAI (' + status + ')');
    expect(post).toHaveBeenCalledTimes(2);
    replay('response.completed');
    replay('response.completed');
    expect((await run()).stitched.bars).toHaveLength(3);
    expect(JSON.stringify(post.mock.calls[2]![2])).toContain('STRIP 2 of 3');
    expect(post).toHaveBeenCalledTimes(4);
  });

  it('stops on cancellation and refuses a mismatched layout before sending the next strip', async () => {
    const controller = new AbortController();
    let previous: StripCheckpoint | undefined;
    replay('response.completed');
    await expect(transcribeVisionStripChunks(strips, tuning, 'openai', vi.fn(), controller.signal, {
      save: async snapshot => { previous = snapshot; controller.abort(); },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(Object.keys(previous!.completed)).toEqual(['0']);
    await expect(transcribeVisionStripChunks(strips.slice(1), tuning, 'openai', vi.fn(), undefined, {
      previous, save: vi.fn(),
    })).rejects.toThrow('layout has changed');
    expect(post).toHaveBeenCalledTimes(1);
  });
});
