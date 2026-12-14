import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadCabinetIrBytes,
  loadNamModelJson,
  registerAuditionCabinetIr,
  registerAuditionNamJson,
  saveCabinetIrBytes,
} from './namLibraryDb';
import {
  clearPendingT3kModalResume,
  peekPendingT3kModalResume,
} from './tone3000WebOAuth';
import {
  buildSearchQueryString,
  completePendingWebOAuthRedirectIfPresent,
  consumePendingT3kModalResume,
  DEFAULT_T3K_PUBLISHABLE_KEY,
  downloadT3kModelBytes,
  formatCompactCount,
  formatGearBadge,
  handleWebOAuthCallbackIfPresent,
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

  it('clears persisted web config when reset to defaults and relays COOP-detached OAuth callbacks via pending state', async () => {
    const storage = new Map<string, string>();
    const posted: unknown[] = [];
    const closeSpy = vi.fn();
    const replaceStateSpy = vi.fn();

    class FakeBroadcastChannel {
      postMessage(data: unknown) {
        posted.push(data);
      }
      close() {}
    }

    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    vi.stubGlobal('window', {
      location: {
        origin: 'https://guitarist.tools',
        pathname: '/app.html',
        search: '?code=abc123&state=pending-state-xyz',
        hash: '',
        href: 'https://guitarist.tools/app.html?code=abc123&state=pending-state-xyz',
      },
      name: '',
      opener: null,
      history: { replaceState: replaceStateSpy },
      close: closeSpy,
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
    });

    // Saving custom config writes to storage; resetting to defaults removes stale override
    await updateT3kConfig({
      publishableKey: 't3k_pub_custom_override',
      redirectUri: 'https://guitarist.tools/app.html',
    });
    expect(storage.has('gt_t3k_web_config')).toBe(true);

    await updateT3kConfig({
      publishableKey: DEFAULT_T3K_PUBLISHABLE_KEY,
      redirectUri: 'https://guitarist.tools/app.html',
    });
    expect(storage.has('gt_t3k_web_config')).toBe(false);

    // Without matching pending state (and no opener/name), callback is ignored
    expect(handleWebOAuthCallbackIfPresent()).toBe(false);

    // With matching pending state (e.g. COOP cleared window.opener & window.name), callback relays cleanly
    storage.set(
      'gt_t3k_oauth_pending_state',
      JSON.stringify({ state: 'pending-state-xyz', ts: Date.now() }),
    );
    expect(handleWebOAuthCallbackIfPresent()).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      type: 'gt_t3k_oauth_callback',
      code: 'abc123',
      state: 'pending-state-xyz',
    });
    expect(replaceStateSpy).toHaveBeenCalledOnce();
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it('uses same-tab PKCE redirect on mobile web and completes token exchange + modal resume on return', async () => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    const assignSpy = vi.fn();
    const replaceStateSpy = vi.fn();
    const openSpy = vi.fn();

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    });
    vi.stubGlobal('window', {
      location: {
        origin: 'https://guitarist.tools',
        pathname: '/app.html',
        search: '',
        hash: '#/rig-builder',
        href: 'https://guitarist.tools/app.html#/rig-builder',
        assign: assignSpy,
      },
      name: '',
      opener: null,
      open: openSpy,
      history: { replaceState: replaceStateSpy },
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

    // Start mobile web sign-in: must redirect same tab without calling window.open
    void signInT3k().catch(() => {});
    await vi.waitFor(() => {
      expect(assignSpy).toHaveBeenCalledOnce();
    });
    expect(openSpy).not.toHaveBeenCalled();

    const redirectedUrl = new URL(assignSpy.mock.calls[0]![0] as string);
    expect(redirectedUrl.origin).toBe('https://www.tone3000.com');
    expect(redirectedUrl.pathname).toBe('/api/v1/oauth/authorize');
    const state = redirectedUrl.searchParams.get('state');
    expect(state).toBeTruthy();
    expect(local.has('gt_t3k_oauth_redirect_tx')).toBe(true);

    // Simulate returning from TONE3000 with ?code=...&state=...&tone_id=501
    (window.location as { search: string; href: string }).search =
      `?code=mobile-auth-code&state=${encodeURIComponent(state!)}&tone_id=501`;
    (window.location as { search: string; href: string }).href =
      `https://guitarist.tools/app.html?code=mobile-auth-code&state=${encodeURIComponent(state!)}&tone_id=501`;

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'mobile-access-token',
        refresh_token: 'mobile-refresh-token',
        expires_in: 3600,
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const handled = await completePendingWebOAuthRedirectIfPresent();
    expect(handled).toBe(true);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/app.html#/rig-builder');
    expect(local.has('gt_t3k_oauth_redirect_tx')).toBe(false);
    expect(JSON.parse(local.get('gt_t3k_web_tokens')!)).toMatchObject({
      access_token: 'mobile-access-token',
      refresh_token: 'mobile-refresh-token',
    });

    // Peek is StrictMode-safe (idempotent across double-invoked initializers) until cleared
    expect(peekPendingT3kModalResume()).toMatchObject({
      format: 'nam',
      selectedToneId: 501,
      authError: null,
    });
    expect(peekPendingT3kModalResume()).toMatchObject({
      format: 'nam',
      selectedToneId: 501,
      authError: null,
    });

    const resume = consumePendingT3kModalResume();
    expect(resume).toMatchObject({
      format: 'nam',
      selectedToneId: 501,
      authError: null,
    });
    // Consuming once clears the one-shot resume entry
    expect(consumePendingT3kModalResume()).toBeNull();
    clearPendingT3kModalResume();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
