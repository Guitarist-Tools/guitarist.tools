import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadCabinetIrBytes,
  loadNamModelJson,
  registerAuditionCabinetIr,
  registerAuditionNamJson,
  saveCabinetIrBytes,
} from './namLibraryDb';
import {
  buildSearchQueryString,
  clearLegacyWebTone3000Storage,
  DEFAULT_T3K_PUBLISHABLE_KEY,
  downloadT3kModelBytes,
  formatCompactCount,
  formatGearBadge,
  getT3kStatus,
  getTone3000DefaultPlacement,
  isToneFullRig,
  isToneIr,
  normalizeModel,
  normalizeTone,
  pickTone3000AuditionSample,
  resolveValidatedT3kUrl,
  signInT3k,
  tone3000SavedIrId,
  tone3000SavedNamId,
  updateT3kConfig,
} from './tone3000Client';

describe('tone3000Client', () => {
  it('ships only a public publishable key, never a secret key', () => {
    expect(DEFAULT_T3K_PUBLISHABLE_KEY.startsWith('t3k_pub_')).toBe(true);
    expect(DEFAULT_T3K_PUBLISHABLE_KEY.startsWith('t3k_cs_')).toBe(false);
  });

  it('builds search query strings for NAM and IR formats', () => {
    const namQs = buildSearchQueryString({
      tab: 'search',
      query: '5150 III',
      format: 'nam',
      gear: 'pedal',
      sort: 'downloads-all-time',
      a2Only: true,
      page: 2,
      pageSize: 20,
    });
    expect(namQs).toContain('format=nam');
    expect(namQs).toContain('gears=pedal');
    expect(namQs).toContain('architecture=2');
    expect(namQs).toContain('sort=downloads-all-time');
    expect(namQs).toContain('page=2');

    const irQs = buildSearchQueryString({
      tab: 'search',
      query: 'mesa v30',
      format: 'ir',
      gear: 'amp',
      sort: 'trending',
      a2Only: true,
      page: 1,
      pageSize: 20,
    });
    expect(irQs).toContain('format=ir');
    expect(irQs).not.toContain('gears=');
    expect(irQs).not.toContain('architecture=');
  });

  it('normalizes tones with missing ids, null fields, and mixed string/object tags', () => {
    const tone = normalizeTone({
      id: 42,
      title: 'BE-100 Deluxe',
      description: null,
      gear: 'amp-cab',
      format: 'nam',
      license: null,
      user: { username: 'amalgam', display_name: null },
      makes: [{ name: 'Friedman' }],
      tags: ['plexi', { name: 'high-gain' }, ''],
      downloads_count: 2356,
      favorites_count: 47,
      is_favorite: false,
    });
    expect(tone.makes).toEqual(['Friedman']);
    expect(tone.tags).toEqual(['plexi', 'high-gain']);
    expect(isToneFullRig(tone)).toBe(true);
    expect(isToneIr(tone)).toBe(false);
    expect(formatGearBadge(tone.gear)).toBe('AMP+CAB');
  });

  it('normalizes models with null size and numeric or null architecture_version', () => {
    const a2 = normalizeModel({
      id: 101,
      name: 'Drive',
      size: null,
      model_url: 'https://www.tone3000.com/m/101',
      architecture_version: 2,
    });
    expect(a2.size).toBe('');
    expect(a2.architecture_version).toBe('2');

    const ir = normalizeModel({
      id: 102,
      name: 'Mesa 4x12',
      size: null,
      model_url: 'https://www.tone3000.com/m/102',
      architecture_version: null,
    });
    expect(ir.architecture_version).toBeNull();
    expect(tone3000SavedNamId(101)).toBe('t3k-nam-101');
    expect(tone3000SavedIrId(102)).toBe('t3k-ir-102');
  });

  it('serves in-memory audition NAM and IR assets without touching IndexedDB', async () => {
    const namJson = JSON.stringify({
      version: '0.5.4',
      architecture: 'WaveNet',
      config: { layers: [] },
      weights: [0.1, -0.2],
      metadata: { name: 'Audition Amp', gear_type: 'amp' },
    });
    registerAuditionNamJson('t3k-audition-nam-999', namJson, 'Audition Amp.nam');
    const loadedNam = await loadNamModelJson('t3k-audition-nam-999');
    expect(loadedNam?.json).toBe(namJson);
    expect(loadedNam?.meta.id).toBe('t3k-audition-nam-999');

    const irBytes = new Uint8Array([1, 2, 3, 4]).buffer;
    registerAuditionCabinetIr('t3k-audition-ir-888', irBytes);
    const loadedIr = await loadCabinetIrBytes('t3k-audition-ir-888');
    expect(loadedIr ? Array.from(new Uint8Array(loadedIr)) : []).toEqual([1, 2, 3, 4]);
  });

  it('validates TONE3000 URLs and restricts Bearer auth strictly to tone3000.com', () => {
    expect(resolveValidatedT3kUrl('/api/v1/user')).toEqual({
      url: 'https://www.tone3000.com/api/v1/user',
      attachBearer: true,
    });
    expect(resolveValidatedT3kUrl('https://www.tone3000.com/dl/model.nam')).toEqual({
      url: 'https://www.tone3000.com/dl/model.nam',
      attachBearer: true,
    });
    expect(resolveValidatedT3kUrl('https://cdn.r2.example.com/presigned.nam')).toEqual({
      url: 'https://cdn.r2.example.com/presigned.nam',
      attachBearer: false,
    });

    expect(() => resolveValidatedT3kUrl('')).toThrow(/Missing TONE3000 URL/i);
    expect(() => resolveValidatedT3kUrl('http://www.tone3000.com/dl/model.nam')).toThrow(/non-HTTPS/i);
    expect(() => resolveValidatedT3kUrl('javascript:alert(1)')).toThrow(/non-HTTPS/i);
    expect(() => resolveValidatedT3kUrl('https://user:pass@www.tone3000.com/api/v1/user')).toThrow(/credentials/i);
  });

  it('rejects empty model download URLs and HTML error payloads for IRs', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(downloadT3kModelBytes('   ')).rejects.toThrow(/does not have a download URL/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    const htmlBuf = new TextEncoder().encode('<!DOCTYPE html><html><body>404</body></html>').buffer;
    await expect(saveCabinetIrBytes(htmlBuf, 'bad.wav')).rejects.toThrow(/HTML page/i);
    await expect(saveCabinetIrBytes(new ArrayBuffer(0), 'empty.wav')).rejects.toThrow(/empty/i);
  });

  it('formats compact counts cleanly for tone cards and headers', () => {
    expect(formatCompactCount(0)).toBe('0');
    expect(formatCompactCount(-5)).toBe('0');
    expect(formatCompactCount(42)).toBe('42');
    expect(formatCompactCount(1_250)).toBe('1.3k');
    expect(formatCompactCount(2_000)).toBe('2k');
    expect(formatCompactCount(1_500_000)).toBe('1.5M');
  });

  it('picks a matching audition sample based on rig voicing and tone metadata', () => {
    expect(
      pickTone3000AuditionSample('bass', { title: 'Twin Reverb', gear: 'amp', tags: ['clean'] }),
    ).toBe('bass');
    expect(
      pickTone3000AuditionSample('guitar', { title: 'Ampeg SVT Classic', gear: 'amp', tags: ['bass'] }),
    ).toBe('bass');
    expect(
      pickTone3000AuditionSample('guitar', {
        title: 'Twin Reverb 1965 Full Rig',
        gear: 'amp-cab',
        tags: ['clean', 'jazz'],
      }),
    ).toBe('chord');
    expect(
      pickTone3000AuditionSample('guitar', {
        title: '5150 III Blue Channel — Studio Crunch',
        gear: 'amp',
        tags: ['metal', 'crunch'],
      }),
    ).toBe('riff');
    expect(
      pickTone3000AuditionSample('guitar', {
        title: 'Fender Deluxe Overdrive Lead',
        gear: 'amp',
        tags: ['overdrive'],
      }),
    ).toBe('riff');
  });

  it('blocks web OAuth sign-in on static web and purges any legacy browser token storage', async () => {
    const local = new Map<string, string>([
      ['gt_t3k_web_tokens', JSON.stringify({ access_token: 'stale-token' })],
      ['gt_t3k_web_config', JSON.stringify({ publishableKey: 't3k_pub_old' })],
      ['gt_t3k_oauth_pending_state', 'stale'],
      ['gt_t3k_oauth_redirect_tx', 'stale'],
    ]);
    const session = new Map<string, string>([['gt_t3k_oauth_resume', 'stale']]);

    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => local.get(k) ?? null,
        setItem: (k: string, v: string) => {
          local.set(k, v);
        },
        removeItem: (k: string) => {
          local.delete(k);
        },
      },
      sessionStorage: {
        getItem: (k: string) => session.get(k) ?? null,
        setItem: (k: string, v: string) => {
          session.set(k, v);
        },
        removeItem: (k: string) => {
          session.delete(k);
        },
      },
    });

    const status = await getT3kStatus();
    expect(status.signedIn).toBe(false);
    expect(status.user).toBeNull();
    expect(local.size).toBe(0);
    expect(session.size).toBe(0);

    await expect(signInT3k()).rejects.toThrow(/native Guitarist Tools desktop or mobile app/i);
    await expect(
      updateT3kConfig({ publishableKey: DEFAULT_T3K_PUBLISHABLE_KEY, redirectUri: 'auto' }),
    ).rejects.toThrow(/native Guitarist Tools desktop or mobile app/i);

    local.set('gt_t3k_web_tokens', 'stale');
    clearLegacyWebTone3000Storage();
    expect(local.has('gt_t3k_web_tokens')).toBe(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps TONE3000 format and gear metadata to smart default rig slots', () => {
    expect(getTone3000DefaultPlacement({ format: 'nam', gear: 'pedal' })).toBe('pre-pedal');
    expect(getTone3000DefaultPlacement({ format: 'nam', gear: 'outboard' })).toBe('post-pedal');
    expect(getTone3000DefaultPlacement({ format: 'nam', gear: 'amp' })).toBe('amp');
    expect(getTone3000DefaultPlacement({ format: 'nam', gear: 'amp-cab' })).toBe('amp');
    expect(getTone3000DefaultPlacement({ format: 'ir', gear: 'cab' })).toBe('ir');
    expect(getTone3000DefaultPlacement({ format: 'wav', gear: 'cab' })).toBe('ir');
  });
});
