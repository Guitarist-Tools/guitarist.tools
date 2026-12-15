import { describe, expect, it, vi } from 'vitest';
import * as providerModule from './tabAiProvider';
import * as detectionModule from './tabTuningDetection';
import { readTabHeader } from './tabAiTuning';

describe('readTabHeader', () => {
  it('configures low thinkingLevel for Gemini 4 and handles non-object JSON replies safely', async () => {
    vi.spyOn(detectionModule, 'renderTabTuningCrop').mockResolvedValue('AAAA');
    const streamSpy = vi.spyOn(providerModule, 'streamTabAi');
    const file = new File(['img'], 'scan.png', { type: 'image/png' });
    const local = { stringCount: 6 as const };
    const signal = new AbortController().signal;

    streamSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      rawText: 'null',
      usage: { input: 1, output: 1 },
    });

    const nullReply = await readTabHeader('gemini', file, local, 'guitar', signal);
    expect(nullReply).toEqual(local);
    expect(streamSpy).toHaveBeenCalledWith(
      'gemini',
      'gemini-4-hydrogen',
      expect.objectContaining({
        generationConfig: expect.objectContaining({
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingLevel: 'low' },
        }),
      }),
      expect.any(Function),
      signal,
    );

    streamSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      rawText: '["unexpected-array"]',
      usage: { input: 1, output: 1 },
    });
    const arrayReply = await readTabHeader('gemini', file, local, 'guitar', signal);
    expect(arrayReply).toEqual(local);
  });
});
