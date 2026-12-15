import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTuningConfigByPresetId } from '../../domain/tuning';
import { importTabPdf, parseTabResponse, transcribeVisionStripChunks } from '../pdfTabImporter';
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
