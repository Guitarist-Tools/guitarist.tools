import { describe, expect, it } from 'vitest';
import { createDefaultPedalboard, createPedalInstance, type SavedRigPreset } from './pedalboard';
import {
  classifyRigPresetCategory,
  filterAndSortRigs,
  formatRigButtonLabel,
  fuzzyScoreRig,
  fuzzyScoreText,
  matchesBypassQuery,
  pickRigPreviewSample,
  summarizeRigTone,
} from './rigSearch';

function makeRig(
  id: string,
  name: string,
  opts?: {
    tagline?: string;
    ampName?: string;
    irName?: string;
    namEnabled?: boolean;
    cabEnabled?: boolean;
    activePedals?: number;
    isFactory?: boolean;
  },
): SavedRigPreset {
  const board = createDefaultPedalboard();
  board.nam = {
    ...board.nam,
    enabled: opts?.namEnabled ?? true,
    activeProfileName: opts?.ampName ?? '5150 Lead',
    cabEnabled: opts?.cabEnabled ?? true,
    activeIrName: opts?.irName ?? '4x12 V30',
  };
  board.pedals = Array.from({ length: opts?.activePedals ?? 0 }, (_, idx) =>
    createPedalInstance('ts808', { id: `p-${idx}`, enabled: true }),
  );
  return {
    id,
    name,
    tagline: opts?.tagline ?? '',
    board,
    isFactory: opts?.isFactory ?? false,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('fuzzyScoreText', () => {
  it('ranks exact > prefix > word-boundary > substring > subsequence matches', () => {
    const exact = fuzzyScoreText('Marshall JCM800', 'marshall jcm800');
    const prefix = fuzzyScoreText('Marshall JCM800', 'marsh');
    const wordBoundary = fuzzyScoreText('Marshall JCM800', 'jcm');
    const substring = fuzzyScoreText('Marshall JCM800', 'shall');
    const subseq = fuzzyScoreText('Marshall JCM800', 'mj8');
    const miss = fuzzyScoreText('Marshall JCM800', 'fender');

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordBoundary);
    expect(wordBoundary).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(subseq);
    expect(subseq).toBeGreaterThan(0);
    expect(miss).toBe(0);
  });

  it('matches empty query with positive score', () => {
    expect(fuzzyScoreText('Twin Clean', '   ')).toBe(1);
  });
});

describe('filterAndSortRigs', () => {
  const rigs = [
    makeRig('r1', 'Twin Clean', { ampName: 'Fender Twin Reverb', irName: '2x12 Jensen' }),
    makeRig('r2', '5150 Rhythm', { ampName: 'Peavey 5150', irName: 'Mesa 4x12' }),
    makeRig('r3', 'Blues Breaker', { ampName: 'Marshall JTM45', irName: '2x12 Greenback' }),
    makeRig('r4', 'Ambient Lead', { ampName: 'Dumble ODS', irName: '1x12 EVM12L' }),
  ];

  it('sorts rigs alphabetically when query is empty', () => {
    const sorted = filterAndSortRigs(rigs, '');
    expect(sorted.map((r) => r.name)).toEqual([
      '5150 Rhythm',
      'Ambient Lead',
      'Blues Breaker',
      'Twin Clean',
    ]);
  });

  it('finds rigs via fuzzy subsequence on name', () => {
    const matches = filterAndSortRigs(rigs, 'blbrk');
    expect(matches.map((r) => r.name)).toEqual(['Blues Breaker']);
  });

  it('matches amp capture name and cabinet IR name when searching', () => {
    expect(filterAndSortRigs(rigs, 'jtm45').map((r) => r.name)).toEqual(['Blues Breaker']);
    expect(filterAndSortRigs(rigs, 'greenback').map((r) => r.name)).toEqual(['Blues Breaker']);
    expect(filterAndSortRigs(rigs, 'mesa').map((r) => r.name)).toEqual(['5150 Rhythm']);
  });

  it('prefers direct rig name match over amp-only match', () => {
    const twinNamed = makeRig('a', 'Fender Sparkle', { ampName: 'Vox AC30' });
    const ampOnly = makeRig('b', 'Studio Clean', { ampName: 'Fender Sparkle' });
    expect(fuzzyScoreRig(twinNamed, 'fender')).toBeGreaterThan(fuzzyScoreRig(ampOnly, 'fender'));
  });

  it('classifies rig presets and selects matching preview samples', () => {
    const clean = makeRig('c', 'Fender Deluxe Clean', { ampName: 'Fender Deluxe Reverb' });
    const crunch = makeRig('r', 'British Crunch', { ampName: 'Vox AC10' });
    const metal = makeRig('m', 'Modern Metal', { ampName: 'EVH 5150 III' });
    const bass: SavedRigPreset = {
      ...makeRig('b', 'P-Bass Studio', { ampName: 'Ampeg SVT' }),
      voicing: 'bass',
    };

    expect(classifyRigPresetCategory(clean)).toBe('clean');
    expect(classifyRigPresetCategory(crunch)).toBe('crunch');
    expect(classifyRigPresetCategory(metal)).toBe('high-gain');
    expect(classifyRigPresetCategory(bass)).toBe('bass');

    expect(pickRigPreviewSample(clean)).toBe('chord');
    expect(pickRigPreviewSample(crunch)).toBe('riff');
    expect(pickRigPreviewSample(metal)).toBe('riff');
    expect(pickRigPreviewSample(bass)).toBe('bass');
  });
});

describe('matchesBypassQuery', () => {
  it('shows Bypass for empty query and bypass/direct/modeler terms', () => {
    expect(matchesBypassQuery('')).toBe(true);
    expect(matchesBypassQuery('bypass')).toBe(true);
    expect(matchesBypassQuery('byp')).toBe(true);
    expect(matchesBypassQuery('direct')).toBe(true);
    expect(matchesBypassQuery('modeler')).toBe(true);
    expect(matchesBypassQuery('off')).toBe(true);
  });

  it('hides Bypass when searching for a specific amp name', () => {
    expect(matchesBypassQuery('5150')).toBe(false);
    expect(matchesBypassQuery('marshall')).toBe(false);
  });
});

describe('summarizeRigTone', () => {
  it('joins amp capture, cabinet IR, and enabled pedal count', () => {
    const rig = makeRig('r1', 'Lead', {
      ampName: 'SLO-100',
      irName: 'Mesa 4x12',
      activePedals: 2,
    });
    expect(summarizeRigTone(rig)).toBe('SLO-100 · Mesa 4x12 · 2 pedals');
  });

  it('handles singular pedal and pedals-only chains', () => {
    const rig = makeRig('r2', 'Clean Boost', {
      namEnabled: false,
      cabEnabled: false,
      activePedals: 1,
    });
    expect(summarizeRigTone(rig)).toBe('Pedals only · 1 pedal');
  });
});

describe('formatRigButtonLabel', () => {
  it('returns Rig: Bypass when empty and truncates long custom rig names cleanly', () => {
    expect(formatRigButtonLabel(null)).toBe('Rig: Bypass');
    expect(formatRigButtonLabel('5150 Lead')).toBe('Rig: 5150 Lead');
    const longLabel = formatRigButtonLabel(
      'Custom Mesa Boogie Dual Rectifier Modern High Gain Lead v2',
    );
    expect(longLabel.endsWith('…')).toBe(true);
    expect(longLabel.length).toBeLessThanOrEqual(27);
  });
});
