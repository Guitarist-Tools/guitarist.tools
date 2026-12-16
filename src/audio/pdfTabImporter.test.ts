import { setTabKey } from './tabImport/tabAiTransport';
import { getTuningConfigByPresetId } from '../domain/tuning';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as visionContextBuilder from './tabImport/visionContextBuilder';
import {
  buildGeminiTabRequest,
  DEFAULT_FALLBACK_BPM,
  GEMINI_FALLBACK_MODELS,
  GEMINI_TAB_MODEL,
  importTabImage,
  isRetryableGeminiStatus,
  parseTabResponse,
  resolveImportedBpm,
  stitchParsedTabPages,
  StripValidationError,
} from './pdfTabImporter';
import { importTabFromFile, isSupportedTabFileName } from './tabImport';

afterEach(() => setTabKey('gemini', ''));

describe('pdfTabImporter (Gemini 4 Hydrogen, structured bars, truncated recovery & 503 failover)', () => {
  it('uses Gemini 4 Hydrogen with 65536 maxOutputTokens, structured bar schema, and fallback models', () => {
    expect(GEMINI_TAB_MODEL).toBe('gemini-4-hydrogen');
    expect(GEMINI_FALLBACK_MODELS).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.8-flash',
      'gemini-4-argon',
    ]);

    const payload = buildGeminiTabRequest('iVBORw0KGgo=');
    expect(payload.generationConfig.responseMimeType).toBe('application/json');
    expect('responseSchema' in payload.generationConfig).toBe(true);
    expect('temperature' in payload.generationConfig).toBe(false);
    expect(payload.generationConfig.maxOutputTokens).toBe(65536);

    expect(isRetryableGeminiStatus(503)).toBe(true);
    expect(isRetryableGeminiStatus(429)).toBe(true);
    expect(isRetryableGeminiStatus(401)).toBe(false);
  });

  it('parses structured JSON bars (e.g. Seek And Destroy Intro) and generates clean 6-string ASCII', () => {
    const raw = JSON.stringify({
      title: 'Seek And Destroy',
      artist: 'Metallica',
      bpm: 140,
      bars: [
        {
          steps: 16,
          notes: [
            { s: 5, f: 0, t: 0, k: 'pm' },
            { s: 5, f: 0, t: 2, k: 'pm' },
            { s: 3, f: 7, t: 4, k: 'h' },
            { s: 3, f: 8, t: 5, k: 'p' },
            { s: 3, f: 7, t: 6 },
          ],
        },
      ],
    });

    const parsed = parseTabResponse(raw);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.artist).toBe('Metallica');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(1);
    expect(parsed.bars[0]!.stepsPerBar).toBe(16);
    expect(parsed.ascii).toContain('PM|');
    expect(parsed.ascii).toMatch(/A\s*\|0--/);
    expect(parsed.ascii).toMatch(/G\s*\|/);
  });

  it('preserves alternating per-note palm mutes (Seek And Destroy riff 2: E0 pm vs A7/A5/E7/E6 open)', () => {
    const raw = JSON.stringify({
      title: 'Seek And Destroy',
      artist: 'Metallica',
      bpm: 140,
      bars: [
        {
          steps: 8,
          notes: [
            { s: 6, f: 0, t: 0, k: 'pm' },
            { s: 5, f: 7, t: 1 },
            { s: 6, f: 0, t: 2, k: 'pm' },
            { s: 5, f: 5, t: 3 },
            { s: 6, f: 0, t: 4, k: 'pm' },
            { s: 6, f: 7, t: 5 },
            { s: 6, f: 0, t: 6, k: 'pm' },
            { s: 6, f: 6, t: 7 },
          ],
        },
      ],
    });

    const parsed = parseTabResponse(raw);
    const cols = parsed.bars[0]!.columns;
    expect(cols[0]!.isPalmMuted).toBe(true);
    expect(cols[1]!.isPalmMuted).toBe(false);
    expect(cols[2]!.isPalmMuted).toBe(true);
    expect(cols[3]!.isPalmMuted).toBe(false);
    expect(cols[4]!.isPalmMuted).toBe(true);
    expect(cols[5]!.isPalmMuted).toBe(false);
    expect(cols[6]!.isPalmMuted).toBe(true);
    expect(cols[7]!.isPalmMuted).toBe(false);
  });

  it('recovers complete bars even when a huge 250-bar structured JSON response is truncated mid-output', () => {
    const truncated =
      '{"title":"Seek And Destroy","artist":"Metallica","bpm":140,"bars":[{"steps":8,"notes":[{"s":5,"f":0,"t":0},{"s":4,"f":7,"t":2}]},{"steps":8,"notes":[{"s":5,"f":0,"t":0},{"s":4,"f":5,"t":4}]},{"steps":8,"notes":[{"s":6,"f":';
    const parsed = parseTabResponse(truncated);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(2);
  });

  it('recovers escaped newlines when an ASCII JSON response is truncated mid-string', () => {
    const truncatedAsciiJson =
      '{"title":"Seek And Destroy","bpm":140,"ascii":"e|----------------|\\nB|----------------|\\nG|----------------|\\nD|----5---7-------|\\nA|----3---5-------|\\nE|0-0-------------|\\n\\ne|----';
    const parsed = parseTabResponse(truncatedAsciiJson);
    expect(parsed.title).toBe('Seek And Destroy');
    expect(parsed.bpm).toBe(140);
    expect(parsed.bars.length).toBe(1);
  });

  it('automatically fails over to the next Gemini model when Gemini 4 Hydrogen returns 503 UNAVAILABLE', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand.' },
          }),
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: 'Seek And Destroy',
                        artist: 'Metallica',
                        bpm: 140,
                        bars: [
                          {
                            steps: 8,
                            notes: [
                              { s: 5, f: 0, t: 0, k: 'pm' },
                              { s: 4, f: 7, t: 2 },
                            ],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const dummyFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'seek.png', {
        type: 'image/png',
      });
      const statuses: string[] = [];
      await setTabKey('gemini', 'test-key');
      const result = await importTabImage(dummyFile, { provider: 'gemini', onProgress: p => statuses.push(p.message) });
      expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('test-key');
      expect(fetchMock.mock.calls[0]?.[1].headers['x-goog-api-key']).toBe('test-key');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain('gemini-4-hydrogen');
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain('gemini-4-neon');
      expect(result.model).toBe('gemini-4-neon');
      expect(result.bpm).toBe(140);
      expect(result.bars.length).toBe(1);
      expect(statuses.some((s) => s.includes('503'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps Base BPM optional and prefers PDF/Gemini detected tempo when blank', () => {
    expect(resolveImportedBpm('', 140)).toEqual({ bpm: 140, source: 'pdf' });
    expect(resolveImportedBpm('   ', undefined)).toEqual({ bpm: DEFAULT_FALLBACK_BPM, source: 'default' });
    expect(resolveImportedBpm('172', 140)).toEqual({ bpm: 172, source: 'override' });
    expect('error' in resolveImportedBpm('999', 140)).toBe(true);
    expect('error' in resolveImportedBpm('fast', 140)).toBe(true);
  });

  it('stitches page-by-page Vision OMR results preserving sustain bars, 5/4 beats, and mid-song tempo changes', () => {
    const pageReq = buildGeminiTabRequest('iVBORw0KGgo=', {
      mimeType: 'image/png',
      pageIndex: 1,
      totalPages: 5,
    });
    const dataPart = pageReq.contents[0]!.parts[1] as { inlineData: { mimeType: string } };
    expect(dataPart.inlineData.mimeType).toBe('image/png');
    expect((pageReq.contents[0]!.parts[0] as { text: string }).text).toContain('STRIP 2 of 5');

    const page1 = parseTabResponse(
      JSON.stringify({
        title: 'Run To The Hills',
        artist: 'Iron Maiden',
        bpm: 120,
        bars: [
          {
            barNumber: 5,
            section: 'Intro',
            steps: 16,
            notes: [
              { s: 1, f: 12, t: 0 },
              { s: 2, f: 15, t: 0, k: 'b' },
            ],
          },
        ],
      }),
    );

    const page2 = parseTabResponse(
      JSON.stringify({
        bars: [
          {
            barNumber: 24,
            beats: 5,
            steps: 10,
            notes: [{ s: 2, f: 8, t: 0 }],
          },
          {
            barNumber: 25,
            bpm: 180,
            steps: 8,
            sustain: true,
            notes: [],
          },
          {
            barNumber: 27,
            section: 'Verse 2',
            steps: 16,
            notes: [
              { s: 5, f: 5, t: 0, k: 'pm' },
              { s: 4, f: 7, t: 0, k: 'pm' },
            ],
          },
        ],
      }),
    );

    const stitched = stitchParsedTabPages([page1, page2]);
    expect(stitched.title).toBe('Run To The Hills');
    expect(stitched.bpm).toBe(120);
    expect(stitched.bars).toHaveLength(4);
    expect(stitched.bars.map((b) => b.index)).toEqual([0, 1, 2, 3]);
    expect(stitched.bars.map((b) => b.barNumber)).toEqual([5, 24, 25, 27]);
    expect(stitched.bars[1]!.beats).toBe(5);
    expect(stitched.bars[2]!.bpm).toBe(180);
    expect(stitched.bars[2]!.columns.every((c) => c.notes.length === 0)).toBe(true);
    expect(stitched.bars[3]!.section).toBe('Verse 2');
    expect(stitched.bars[3]!.columns[0]!.id).toBe('b3-s0');
  });

  it('routes images directly to Gemini Vision with a session key', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Supersonic',
                      artist: 'Oasis',
                      bpm: 104,
                      bars: [
                        {
                          barNumber: 5,
                          section: 'Intro',
                          steps: 8,
                          notes: [
                            { s: 5, f: 4, t: 0, d: 1 },
                            { s: 4, f: 4, t: 1, d: 1 },
                            { s: 3, f: 2, t: 2, d: 1, k: 'b' },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const rasterFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'supersonic.png', {
        type: 'image/png',
      });
      await setTabKey('gemini', 'test-key');
      const result = await importTabImage(rasterFile, { provider: 'gemini' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.method).toBe('gemini-ai');
      expect(result.title).toBe('Supersonic');
      expect(result.bpm).toBe(104);
      expect(result.bars[0]!.section).toBe('Intro');
      expect(result.bars[0]!.columns[2]!.notes[0]!.technique).toBe('b');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('injects LEGATO 2 OMR-as-Context and prior-strip carry-over into Gemini Vision requests', () => {
    const req = buildGeminiTabRequest('iVBORw0KGgo=', {
      mimeType: 'image/png',
      pageIndex: 2,
      totalPages: 6,
      priorContext: 'Last bar transcribed: #12, meter=4/4, steps=16, active_bpm=164',
      omrContext: 'Bar 1: 5:0(pm) 5:2 5:3',
    });
    const prompt = (req.contents[0]!.parts[0] as { text: string }).text;
    expect(prompt).toContain('PRECEDING STRIP CONTEXT');
    expect(prompt).toContain('Last bar transcribed: #12');
    expect(prompt).toContain('OPTIONAL LOCAL PIXEL-LEVEL OMR DRAFT');
    expect(prompt).toContain('ALWAYS prefer the image if they conflict');
    expect(prompt).toContain('Bar 1: 5:0(pm) 5:2 5:3');
  });

  it('preserves full bend amounts/contours, vibrato on ties, tuplets, dead/ghost/harmonic/accent/letRing, and repeats', () => {
    const raw = JSON.stringify({
      title: 'Solo Showcase',
      bpm: 148,
      bars: [
        {
          barNumber: 130,
          section: 'Solo',
          beats: 6,
          beatType: 8,
          steps: 12,
          repeatStart: true,
          repeatEnd: 2,
          volta: 1,
          notes: [
            { s: 2, f: 15, t: 0, d: 4, k: 'b', bend: 2, bendStyle: 'bend-release' },
            { s: 3, f: 17, t: 4, d: 2, k: 'b', bend: 0.5, bendStyle: 'bend', dotted: true, tuplet: 3 },
            { s: 3, f: 9, t: 6, d: 2, harmonic: 'natural', accent: true, letRing: true },
            { s: 4, f: 0, t: 8, d: 1, dead: true },
            { s: 5, f: 5, t: 9, d: 1, ghost: true },
            { s: 2, f: 20, t: 10, d: 2, tie: true, k: 'v' },
          ],
        },
      ],
    });

    const parsed = parseTabResponse(raw);
    const bar = parsed.bars[0]!;
    expect(bar.beats).toBe(6);
    expect(bar.beatType).toBe(8);
    expect(bar.repeatStart).toBe(true);
    expect(bar.repeatEnd).toBe(2);
    expect(bar.volta).toBe(1);

    const n0 = bar.columns[0]!.notes[0]!;
    expect(n0.technique).toBe('b');
    expect(n0.bendSemitones).toBe(2);
    expect(n0.bendStyle).toBe('bend-release');

    const n1 = bar.columns[4]!.notes[0]!;
    expect(n1.bendSemitones).toBe(0.5);
    expect(n1.dotted).toBe(true);
    expect(n1.tuplet).toBe(3);

    const n2 = bar.columns[6]!.notes[0]!;
    expect(n2.harmonic).toBe('natural');
    expect(n2.accent).toBe(true);
    expect(n2.letRing).toBe(true);

    expect(bar.columns[8]!.notes[0]!.dead).toBe(true);
    expect(bar.columns[9]!.notes[0]!.ghost).toBe(true);

    const n5 = bar.columns[10]!.notes[0]!;
    expect(n5.tied).toBe(true);
    expect(n5.technique).toBe('v');
  });

  it('supports standalone tab image uploads (.png/.jpg/.webp) via unified importTabFromFile', async () => {
    expect(isSupportedTabFileName('riff-screenshot.png')).toBe(true);
    expect(isSupportedTabFileName('photo.jpeg')).toBe(true);
    expect(isSupportedTabFileName('dark-tab.webp')).toBe(true);

    const imgFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'solo-shot.png', {
      type: 'image/png',
    });
    await expect(importTabImage(imgFile)).rejects.toThrow(/API key/i);

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      bpm: 128,
                      bars: [{ steps: 8, notes: [{ s: 1, f: 12, t: 0, d: 2, k: 'b', bend: 1 }] }],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);
    try {
      await setTabKey('gemini', 'test-key');
      const res = await importTabFromFile(imgFile, { provider: 'gemini' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.title).toBe('solo-shot');
      expect(res.bpm).toBe(128);
      expect(res.bars[0]!.columns[0]!.notes[0]!.bendSemitones).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('physical strings and rhythm in visual imports', () => {
  const tuning = getTuningConfigByPresetId('8-f-standard')!;
  const bar = { steps: 16, notes: [6, 7, 8].map(s => ({ s, f: 0, t: 3, d: 2 })), rests: [{ t: 0, d: 3 }] };

  it('keeps simultaneous low strings, including across recovery and stitching', () => {
    const first = parseTabResponse(JSON.stringify({ bars: [bar] }), undefined, tuning);
    const second = parseTabResponse('{"bars":[' + JSON.stringify(bar) + ',{"notes":', undefined, tuning);
    const result = stitchParsedTabPages([first, second]);
    expect(result.tuning).toEqual(tuning);
    expect(result.ascii.split('\n')).toHaveLength(8);
    expect(result.bars).toHaveLength(2);
    for (const { columns } of result.bars) {
      expect(columns[0]?.restDurationSteps).toBe(3);
      expect(columns[3]?.notes.map(n => [n.stringIndex, n.midiNote, n.durationSteps]))
        .toEqual([[5, 39, 2], [6, 34, 2], [7, 29, 2]]);
    }
  });

  it('rejects a string outside the selected range before conversion', () => {
    expect(() => parseTabResponse(JSON.stringify({ bars: [bar] }))).toThrow('Invalid string 7');
  });

  it.each(['openai', 'gemini'] as const)('locates a duplicate onset within a %s strip', provider => {
    const raw = JSON.stringify({ bars: [bar, { ...bar, barNumber: 34, notes: [...bar.notes, bar.notes[2]] }] });
    const parse = () => parseTabResponse(raw, 'model', tuning, true, provider, true);
    expect(parse).toThrow(StripValidationError);
    expect(parse).toThrow('Invalid note in bar 2 of this strip. Two notes start on string 8 at step 4.');
  });

  it.each([
    [null, 'bar structure'],
    [{ notes: 'not-an-array' }, 'note list'],
    [{ notes: [null] }, 'note'],
    [{ notes: [{ s: 8, t: 0, f: 1, k: {} }] }, 'playing technique'],
    [{ notes: [{ s: 'private text', t: 0, f: 1 }] }, 'string'],
    [{ notes: [{ s: 9, t: 0, f: 1 }] }, 'string 9'],
    [{ steps: 3 }, 'bar length'],
    [{ rests: [null] }, 'rest'],
  ] as const)('reports malformed entries without echoing the response (%j)', (entry, cause) => {
    const raw = JSON.stringify({ bars: [entry] });
    const parse = () => parseTabResponse(raw, 'model', tuning, false, 'gemini', true);
    expect(parse).toThrow(StripValidationError);
    expect(parse).toThrow(`Invalid ${cause} in bar 1 of this strip.`);
  });

  it.each([
    [{ notes: [{ s: 8, t: 16, f: 0 }] }, 'note on string 8 must start between steps 1 and 16'],
    [{ notes: [{ s: 8, t: 0, f: 0, d: 0 }] }, 'note on string 8 at step 1 must last'],
    [{ notes: [{ s: 8, t: 15, f: 0, d: 2 }] }, 'note on string 8 at step 16 extends past the end'],
    [{ notes: [{ s: 8, t: 4, f: 25 }] }, 'note on string 8 at step 5 needs a fret from 0 to 24'],
    [{ rests: [{ t: 15, d: 2 }] }, 'rest at step 16 extends past the end'],
  ] as const)('distinguishes timing and fret errors (%j)', (entry, cause) => {
    const raw = JSON.stringify({ bars: [{ steps: 16, ...entry }] });
    const parse = () => parseTabResponse(raw, 'model', tuning, false, 'openai', true);
    expect(parse).toThrow(StripValidationError);
    expect(parse).toThrow(cause);
  });

  it.each(['{"bars":[', '{}', '{"bars":[]}'])('flags incomplete or empty live responses (%s)', raw => {
    expect(() => parseTabResponse(raw, 'model', tuning, false, 'openai', true)).toThrow(StripValidationError);
  });

  it('uses the detected string count from annotated image chunks when importTabImage is called without tuning', async () => {
    await setTabKey('gemini', 'AIzaImgKey');
    vi.spyOn(visionContextBuilder, 'renderAnnotatedImageChunks').mockResolvedValueOnce([
      { base64Png: 'cG5n', label: 'img sys 1–1', pageNumber: 1, detectedStringCount: 8 },
    ]);
    const ssePayload = `data: ${JSON.stringify({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              {
                text: JSON.stringify({
                  bars: [{ steps: 8, notes: [{ s: 8, f: 0, t: 0, d: 2 }] }],
                }),
              },
            ],
          },
        },
      ],
    })}\n\n`;
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(ssePayload, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const imgFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'eight-string.png', {
        type: 'image/png',
      });
      const result = await importTabImage(imgFile, { provider: 'gemini' });
      expect(result.tuning?.stringCount).toBe(8);
      expect(result.bars[0]!.columns[0]!.notes[0]!.stringIndex).toBe(7);
      const sentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
        contents: Array<{ parts: Array<{ text?: string }> }>;
      };
      expect(sentBody.contents[0]!.parts[0]!.text).toContain('Line 8 = ');
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it.each(['4-bass-standard', '5-bass-standard', '6-bass-standard', '7-bb-standard', '8-f-standard'])(
    'builds the prompt and schema from %s', id => {
      const config = getTuningConfigByPresetId(id)!;
      const req = buildGeminiTabRequest('image', { tuning: config });
      const prompt = req.contents[0]!.parts[0]!.text!;
      expect(prompt).toContain('Line ' + config.stringCount + ' = ');
      expect(prompt).not.toContain('Line ' + (config.stringCount + 1) + ' = ');
      expect(JSON.stringify(req.generationConfig.responseSchema)).toContain(config.stringCount + ' (bottom)');
    },
  );
});
