import { describe, expect, it } from 'vitest';
import { normalizePracticeDataWithDefaults, sanitizeReferenceUrl } from './practiceNormalization';
import { createInitialPracticeData } from '../state/storage';

describe('practiceNormalization reference link validation', () => {
  it('allows only http and https reference URLs', () => {
    expect(sanitizeReferenceUrl('https://guitarist.tools/guide')).toBe('https://guitarist.tools/guide');
    expect(sanitizeReferenceUrl('http://example.com/tab')).toBe('http://example.com/tab');
    expect(sanitizeReferenceUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeReferenceUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeReferenceUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizeReferenceUrl('not-a-url')).toBeNull();
  });

  it('strips unsafe or malformed WorkoutBlock.links during normalization', () => {
    const base = createInitialPracticeData();
    const raw = {
      ...base,
      customWorkouts: [
        {
          id: 'w-links',
          name: 'Links Test',
          description: '',
          updatedAt: '2026-12-24T00:00:00.000Z',
          blocks: [
            {
              id: 'b-1',
              title: 'Block',
              durationMin: 5,
              cues: [],
              links: [
                { label: 'Valid', url: 'https://guitarist.tools/' },
                { label: 'Bad JS', url: 'javascript:alert(1)' },
                { label: 'Bad File', url: 'file:///etc/hosts' },
                { label: '   ', url: 'https://example.com' },
                null,
              ],
            },
          ],
        },
      ],
    };

    const normalized = normalizePracticeDataWithDefaults(raw as never, base);
    const block = normalized.customWorkouts.find((w) => w.id === 'w-links')?.blocks[0];
    expect(block?.links).toEqual([{ label: 'Valid', url: 'https://guitarist.tools/' }]);
  });
});
