import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getJamEngineStatus,
  loadJamSettings,
  normalizeJamSettings,
  saveJamSettings,
} from './jamApi';
import {
  isJamModelId,
  MAGENTA_MRT3_MIXED_MODEL_ID,
  MAGENTA_MRT3_MODEL_ID,
  MAGENTA_MRT3_Q4_MODEL_ID,
  MAGENTA_MRT3_Q6_MODEL_ID,
  MAGENTA_MRT3_Q8_CB8_MODEL_ID,
} from '../audio/localModelsApi';
import {
  DEFAULT_JAM_SETTINGS,
  getJamModelOption,
  JAM_MODEL_OPTIONS,
  JAM_ROLE_OPTIONS,
  JAM_STYLE_PRESETS,
  resolveSelectedJamModel,
} from './types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe('jamApi settings normalization and persistence', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { localStorage: createMemoryStorage() },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  });

  it('falls back to defaults for empty or invalid input', () => {
    expect(normalizeJamSettings(null)).toEqual(DEFAULT_JAM_SETTINGS);
    expect(normalizeJamSettings('invalid')).toEqual(DEFAULT_JAM_SETTINGS);
    expect(
      normalizeJamSettings({
        prompt: '   ',
        role: 'kazoo',
        inputGainDb: Number.NaN,
      }),
    ).toEqual(DEFAULT_JAM_SETTINGS);
  });

  it('clamps out-of-range numeric controls and preserves valid role and prompt', () => {
    const normalized = normalizeJamSettings({
      prompt: 'tight funk groove',
      role: 'drums',
      inputGainDb: 99,
      dryMonitorLevel: -2,
      accompanimentLevel: 10,
      temperature: 5,
      topK: 1,
      cfgMusiccoca: 9,
      cfgAudio: -1,
      cfgRole: 9,
    });
    expect(normalized).toEqual({
      prompt: 'tight funk groove',
      role: 'drums',
      inputGainDb: 24,
      dryMonitorLevel: 0,
      accompanimentLevel: 1.5,
      temperature: 1.5,
      topK: 5,
      cfgMusiccoca: 4,
      cfgAudio: 0,
      cfgRole: 4,
    });
  });

  it('round-trips saved Jam settings through localStorage', () => {
    const custom = {
      ...DEFAULT_JAM_SETTINGS,
      prompt: 'smoky blues shuffle',
      role: 'bass+drums+other' as const,
      inputGainDb: 12,
      dryMonitorLevel: 0.4,
    };
    saveJamSettings(custom);
    expect(loadJamSettings()).toEqual(custom);
  });

  it('uses only supported MRT3 roles across all style presets', () => {
    const roleIds = new Set(JAM_ROLE_OPTIONS.map((r) => r.id));
    expect(roleIds.size).toBe(7);
    for (const preset of JAM_STYLE_PRESETS) {
      expect(roleIds.has(preset.suggestedRole)).toBe(true);
      expect(preset.prompt.trim().length).toBeGreaterThan(5);
    }
  });

  it('returns null engine status cleanly outside the Tauri desktop runtime', async () => {
    expect(await getJamEngineStatus()).toBeNull();
  });

  it('recognizes all 5 MRT3 model variants and resolves Pro-tier realtime capabilities', () => {
    const expectedIds = [
      MAGENTA_MRT3_Q8_CB8_MODEL_ID,
      MAGENTA_MRT3_Q6_MODEL_ID,
      MAGENTA_MRT3_MIXED_MODEL_ID,
      MAGENTA_MRT3_Q4_MODEL_ID,
      MAGENTA_MRT3_MODEL_ID,
    ] as const;
    expect(JAM_MODEL_OPTIONS.map((o) => o.id)).toEqual(expectedIds);
    for (const id of expectedIds) {
      expect(isJamModelId(id)).toBe(true);
      const opt = getJamModelOption(id);
      expect(opt.id).toBe(id);
      expect(opt.proTierRealtime).toBe(id !== MAGENTA_MRT3_MODEL_ID);
    }
    expect(isJamModelId('magenta_mrt3_unknown')).toBe(false);
    expect(resolveSelectedJamModel(MAGENTA_MRT3_Q8_CB8_MODEL_ID, null)).toBe(
      MAGENTA_MRT3_Q8_CB8_MODEL_ID,
    );
    expect(resolveSelectedJamModel(MAGENTA_MRT3_Q6_MODEL_ID, null)).toBe(MAGENTA_MRT3_Q6_MODEL_ID);
    expect(resolveSelectedJamModel(MAGENTA_MRT3_MIXED_MODEL_ID, null)).toBe(
      MAGENTA_MRT3_MIXED_MODEL_ID,
    );
  });
});
