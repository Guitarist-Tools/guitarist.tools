import bassHtml from '../../bass/index.html?raw';
import guitarHtml from '../../guitar/index.html?raw';
import indexHtml from '../../index.html?raw';
import landingAnalyticsMockSource from '../landing/landingAnalyticsMock.ts?raw';
import landingMockShellSource from '../landing/landingMockShell.ts?raw';
import landingRigFacadeSource from '../landing/landingRigFacade.ts?raw';
import landingScaleExplorerMockSource from '../landing/landingScaleExplorerMock.ts?raw';
import landingTunerMockSource from '../landing/landingTunerMock.ts?raw';
import landingSongsMockSource from '../landing/landingSongsMock.ts?raw';
import landingTabsMockSource from '../landing/landingTabsMock.ts?raw';
import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';
import {
  DEFAULT_LOCALE,
  getLanguageOption,
  isSupportedLocale,
  normalizeLocale,
  readStoredLocale,
  SUPPORTED_LANGUAGES,
  type LocaleCode,
} from './catalog';
import { landingEn, type LandingTranslationKey } from './landing/en';
import { loadLandingDictionary } from './landing/loader';
import { loadLocaleDictionary, translateFromDict } from './loader';
import { en, type TranslationKey } from './locales/en';

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{(\w+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

describe('i18n catalog & zero-overhead loader', () => {
  it('supports 10 popular global languages plus Bulgarian (11 total) with English default', () => {
    expect(DEFAULT_LOCALE).toBe('en');
    expect(SUPPORTED_LANGUAGES).toHaveLength(11);
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
    expect(codes).toContain('en');
    expect(codes).toContain('bg');
    expect(new Set(codes).size).toBe(11);
  });

  it('normalizes valid locale codes, region tags, and falls back to English', () => {
    expect(normalizeLocale('bg')).toBe('bg');
    expect(normalizeLocale('bg-BG')).toBe('bg');
    expect(normalizeLocale('es-MX')).toBe('es');
    expect(normalizeLocale('zh-CN')).toBe('zh');
    expect(normalizeLocale('unknown-XX')).toBe('en');
    expect(normalizeLocale(null)).toBe('en');
    expect(isSupportedLocale('ja')).toBe(true);
    expect(isSupportedLocale('xx')).toBe(false);
    expect(getLanguageOption('bg').nativeName).toBe('Български');
  });

  it('loads all 11 locales with 100% key parity, non-empty strings, and matching placeholders', async () => {
    const enKeys = Object.keys(en) as TranslationKey[];
    expect(enKeys.length).toBeGreaterThan(200);

    for (const lang of SUPPORTED_LANGUAGES) {
      const dict = await loadLocaleDictionary(lang.code);
      const dictKeys = Object.keys(dict) as TranslationKey[];
      expect(dictKeys.sort()).toEqual([...enKeys].sort());

      for (const key of enKeys) {
        const value = dict[key];
        expect(typeof value, `${lang.code}:${key}`).toBe('string');
        expect(value.trim().length, `${lang.code}:${key} must not be empty`).toBeGreaterThan(0);
        expect(
          extractPlaceholders(value),
          `${lang.code}:${key} placeholders must match en`,
        ).toEqual(extractPlaceholders(en[key]));
      }
    }
  });

  it('performs O(1) raw lookup without vars and interpolates vars accurately', async () => {
    const bgDict = await loadLocaleDictionary('bg');
    expect(translateFromDict(bgDict, 'nav.settings')).toBe('Настройки');
    expect(translateFromDict(bgDict, 'settings.language.toast', { name: 'Български' })).toBe(
      'Езикът е сменен на Български.',
    );
    expect(translateFromDict(en, 'ramp.ready', { start: '70%', target: '100%' })).toBe(
      'Ready: 70% → 100%',
    );
  });

  it('loads all 10 non-English landing packs with 100% key and placeholder parity across index, guitar, and bass pages', async () => {
    const htmlKeys = [
      ...indexHtml.matchAll(/data-i18n="([^"]+)"/g),
      ...guitarHtml.matchAll(/data-i18n="([^"]+)"/g),
      ...bassHtml.matchAll(/data-i18n="([^"]+)"/g),
    ].map((m) => m[1]!);
    const allMockSources = [
      landingMockShellSource,
      landingSongsMockSource,
      landingTabsMockSource,
      landingRigFacadeSource,
      landingScaleExplorerMockSource,
      landingTunerMockSource,
      landingAnalyticsMockSource,
    ].join('\n');
    const mockKeys = [...allMockSources.matchAll(/data-i18n="(mock\.[^"]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(htmlKeys.length).toBeGreaterThan(100);
    expect(mockKeys.length).toBeGreaterThan(20);

    const enLandingKeys = Object.keys(landingEn) as LandingTranslationKey[];
    const enLandingKeySet = new Set<string>(enLandingKeys);
    for (const k of [...htmlKeys, ...mockKeys]) {
      expect(enLandingKeySet.has(k), `landing data-i18n="${k}" must exist in landingEn`).toBe(
        true,
      );
    }

    const nonEnglish = SUPPORTED_LANGUAGES.map((l) => l.code).filter(
      (c): c is Exclude<LocaleCode, 'en'> => c !== 'en',
    );
    expect(nonEnglish).toHaveLength(10);

    for (const code of nonEnglish) {
      const dict = await loadLandingDictionary(code);
      expect(Object.keys(dict).sort()).toEqual([...enLandingKeys].sort());
      for (const key of enLandingKeys) {
        expect(dict[key].trim().length, `landing:${code}:${key}`).toBeGreaterThan(0);
        expect(
          extractPlaceholders(dict[key]),
          `landing:${code}:${key} placeholders must match landingEn`,
        ).toEqual(extractPlaceholders(landingEn[key]));
      }
    }
  });

  it('defaults to English when unset and preserves language across normalization and JSON backups', () => {
    const initial = createInitialPracticeData();
    // Unset in initial PracticeData so first-visit landing-page language selection can hand off cleanly
    expect(initial.language).toBeUndefined();
    expect(readStoredLocale()).toBe('en');

    const bgNormalized = normalizePracticeData({ ...initial, language: 'bg' });
    expect(bgNormalized.language).toBe('bg');

    const regionNormalized = normalizePracticeData({
      ...initial,
      language: 'de-DE' as LocaleCode,
    });
    expect(regionNormalized.language).toBe('de');

    const corruptNormalized = normalizePracticeData({
      ...initial,
      language: 'xx-INVALID' as LocaleCode,
    });
    expect(corruptNormalized.language).toBe('en');

    const backupJson = serializeBackup(bgNormalized);
    const restored = parseBackup(backupJson, createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.data.language).toBe('bg');
    }
  });
});
