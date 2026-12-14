import { describe, expect, it } from 'vitest';
import {
  computeMixPresetTargets,
  detectActiveMixPreset,
  getStemVisualMeta,
  getVisibleMobileStems,
} from './mobileMixPresets';
import type { StemMetadata, TrackMixState } from './types';

function makeStem(id: string, group: string, isSubStem = false): StemMetadata {
  return {
    id,
    label: id,
    group,
    filename: `${id}.mp3`,
    format: 'mp3',
    size_bytes: 1024,
    is_experimental: false,
    is_sub_stem: isSubStem,
    parent_stem: isSubStem ? 'guitar' : null,
  };
}

const SAMPLE_STEMS: readonly StemMetadata[] = [
  makeStem('vocals', 'vocals'),
  makeStem('drums', 'drums'),
  makeStem('bass', 'bass'),
  makeStem('guitar', 'guitar'),
  makeStem('lead_guitar', 'guitar', true),
  makeStem('rhythm_guitar', 'guitar', true),
  makeStem('piano', 'piano'),
];

describe('mobileMixPresets', () => {
  it('filters split vs combined guitar stems and orders guitar first', () => {
    const split = getVisibleMobileStems(SAMPLE_STEMS, true, 'split');
    expect(split.map((s) => s.id)).toEqual([
      'lead_guitar',
      'rhythm_guitar',
      'vocals',
      'drums',
      'bass',
      'piano',
    ]);

    const combined = getVisibleMobileStems(SAMPLE_STEMS, true, 'combined');
    expect(combined.map((s) => s.id)).toEqual([
      'guitar',
      'vocals',
      'drums',
      'bass',
      'piano',
    ]);
  });

  it('mutes only guitar stems for no-guitar preset and detects it as active', () => {
    const visible = getVisibleMobileStems(SAMPLE_STEMS, true, 'split');
    const targets = computeMixPresetTargets('no-guitar', visible);
    const mix: Record<string, TrackMixState> = {};
    for (const t of targets) {
      mix[t.stemId] = { volume: t.volume, isMuted: t.muted, isSolo: t.solo };
    }

    expect(mix.lead_guitar?.isMuted).toBe(true);
    expect(mix.rhythm_guitar?.isMuted).toBe(true);
    expect(mix.drums?.isMuted).toBe(false);
    expect(mix.bass?.isMuted).toBe(false);
    expect(detectActiveMixPreset(visible, mix)).toBe('no-guitar');
  });

  it('isolates drums and bass for drums-bass preset', () => {
    const visible = getVisibleMobileStems(SAMPLE_STEMS, true, 'combined');
    const targets = computeMixPresetTargets('drums-bass', visible);
    const mix: Record<string, TrackMixState> = {};
    for (const t of targets) {
      mix[t.stemId] = { volume: t.volume, isMuted: t.muted, isSolo: t.solo };
    }

    expect(mix.drums?.isMuted).toBe(false);
    expect(mix.bass?.isMuted).toBe(false);
    expect(mix.guitar?.isMuted).toBe(true);
    expect(mix.vocals?.isMuted).toBe(true);
    expect(detectActiveMixPreset(visible, mix)).toBe('drums-bass');
  });

  it('exposes theme-aware --stem-accent CSS tokens and valid hex fallbacks for all stems', () => {
    for (const stem of [...SAMPLE_STEMS, makeStem('other', 'other'), makeStem('synth', 'other')]) {
      const meta = getStemVisualMeta(stem);
      expect(meta.accent).toMatch(/^var\(--stem-accent-[a-z-]+\)$/);
      expect(meta.accentFallback).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});
