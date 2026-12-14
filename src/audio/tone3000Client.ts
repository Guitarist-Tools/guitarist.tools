import { isTauriRuntime } from './nativeRhythmBridge';
import {
  clearPendingRedirectTx,
  consumePendingT3kModalResume,
  readPendingRedirectTx,
  scrubOAuthQueryParams,
  shouldUseSameTabOAuthRedirect,
  writePendingModalResume,
  writePendingRedirectTx,
  type PendingT3kModalResume,
} from './tone3000WebOAuth';

export { consumePendingT3kModalResume, type PendingT3kModalResume };

export const T3K_API_ORIGIN = 'https://www.tone3000.com';
/** Public OAuth 2.0 `client_id` for guitarist.tools (never a secret key). */
export const DEFAULT_T3K_PUBLISHABLE_KEY =
  (import.meta.env.VITE_T3K_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  't3k_pub_GEG4qamWMa7h0NwM8zLG_Q3qTlYyW1yr';

const STORAGE_WEB_CONFIG = 'gt_t3k_web_config';
const STORAGE_WEB_TOKENS = 'gt_t3k_web_tokens';
const STORAGE_WEB_PENDING_STATE = 'gt_t3k_oauth_pending_state';
const OAUTH_CHANNEL = 'gt_t3k_oauth';
const REFRESH_MARGIN_MS = 60_000;
const WEB_OAUTH_TIMEOUT_MS = 180_000;
const PENDING_STATE_TTL_MS = 300_000;

let activeWebAuthCancel: (() => void) | null = null;
let refreshInFlight: Promise<WebTokens> | null = null;
let webAuthGeneration = 0;

export type T3kTabId = 'search' | 'trending' | 'latest' | 'favorites' | 'downloaded';
export type T3kFormatFilter = 'nam' | 'ir';
export type T3kGearFilter = 'all' | 'amp' | 'amp-cab' | 'pedal' | 'outboard';
export type T3kSortOption = 'trending' | 'best-match' | 'downloads-all-time' | 'newest';

export interface T3kConfig {
  publishableKey: string;
  redirectUri: string;
}

export interface T3kUser {
  username: string;
  display_name: string | null;
}

export interface T3kTone {
  id: number;
  title: string;
  description: string | null;
  gear: string;
  format: string;
  license: string;
  user: T3kUser;
  makes: string[];
  tags: string[];
  a2_models_count: number;
  downloads_count: number;
  favorites_count: number;
  is_favorite: boolean;
}

export interface T3kModel {
  id: number;
  name: string;
  size: string;
  model_url: string;
  architecture_version: string | null;
}

export interface T3kPaginatedTones {
  data: T3kTone[];
  page: number;
  total_pages: number;
  total: number;
}

export interface T3kStatus {
  config: T3kConfig;
  signedIn: boolean;
  user: T3kUser | null;
}

export interface T3kFeedQuery {
  tab: T3kTabId;
  query: string;
  format: T3kFormatFilter;
  gear: T3kGearFilter;
  sort: T3kSortOption;
  a2Only: boolean;
  page: number;
  pageSize?: number;
}

export interface T3kSelectedToneResult {
  user: T3kUser;
  tone: T3kTone | null;
  models: T3kModel[];
}

interface WebTokens {
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

interface RawToneApi {
  id?: number;
  title?: string | null;
  description?: string | null;
  gear?: string | null;
  format?: string | null;
  license?: string | null;
  user?: { username?: string | null; display_name?: string | null } | null;
  makes?: Array<string | { name?: string | null }> | null;
  tags?: Array<string | { name?: string | null }> | null;
  a2_models_count?: number | null;
  downloads_count?: number | null;
  favorites_count?: number | null;
  is_favorite?: boolean | null;
}

interface RawModelApi {
  id?: number;
  name?: string | null;
  size?: string | null;
  model_url?: string | null;
  architecture_version?: string | number | null;
}

export function isToneIr(tone: Pick<T3kTone, 'format' | 'gear'>): boolean {
  return tone.format.toLowerCase() === 'ir' || tone.gear.toLowerCase() === 'cab';
}

export function isToneFullRig(tone: Pick<T3kTone, 'gear'>): boolean {
  return tone.gear === 'amp-cab' || tone.gear === 'full-rig';
}

export function formatGearBadge(gear: string): string {
  switch (gear) {
    case 'amp':
      return 'AMP';
    case 'amp-cab':
    case 'full-rig':
      return 'AMP+CAB';
    case 'pedal':
      return 'PEDAL';
    case 'outboard':
      return 'OUTBOARD';
    case 'cab':
      return 'CAB IR';
    case 'space':
      return 'SPACE';
    default:
      return gear.toUpperCase();
  }
}

export function formatCompactCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return '0';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(count));
}

const BASS_TONE_RE = /\b(bass|svt|ampeg|darkglass|b7k|sansamp)\b/i;
const CLEAN_TONE_RE = /\b(clean|jazz|ambient|acoustic|twang|chime|fender|twin|deluxe|jc-?120)\b/i;
const HIGH_GAIN_TONE_RE =
  /\b(metal|hi[- ]?gain|high[- ]?gain|djent|thrash|5150|rectifier|crunch|overdrive|distortion|lead|fuzz|heavy|drive|rock)\b/i;

/** Picks the most representative built-in audition sample (`chord`, `riff`, or `bass`) for a TONE3000 capture. */
export function pickTone3000AuditionSample(
  boardVoicing: 'guitar' | 'bass' | undefined,
  tone: Pick<T3kTone, 'title' | 'gear' | 'tags'>,
): 'chord' | 'riff' | 'bass' {
  const haystack = `${tone.title} ${tone.gear} ${tone.tags.join(' ')}`;
  if (boardVoicing === 'bass' || BASS_TONE_RE.test(haystack)) {
    return 'bass';
  }
  if (CLEAN_TONE_RE.test(haystack) && !HIGH_GAIN_TONE_RE.test(haystack)) {
    return 'chord';
  }
  return 'riff';
}

export function tone3000SavedNamId(modelId: number): string {
  return `t3k-nam-${modelId}`;
}

export function tone3000SavedIrId(modelId: number): string {
  return `t3k-ir-${modelId}`;
}

export function normalizeTone(raw: RawToneApi): T3kTone {
  const extractNames = (arr: Array<string | { name?: string | null }> | null | undefined): string[] =>
    (arr ?? [])
      .map((item) => (typeof item === 'string' ? item : (item?.name ?? '')))
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

  return {
    id: Number(raw.id ?? 0),
    title: raw.title ?? '',
    description: raw.description ?? null,
    gear: raw.gear ?? '',
    format: raw.format ?? '',
    license: raw.license ?? '',
    user: {
      username: raw.user?.username ?? '',
      display_name: raw.user?.display_name ?? null,
    },
    makes: extractNames(raw.makes),
    tags: extractNames(raw.tags),
    a2_models_count: Number(raw.a2_models_count ?? 0),
    downloads_count: Number(raw.downloads_count ?? 0),
    favorites_count: Number(raw.favorites_count ?? 0),
    is_favorite: Boolean(raw.is_favorite),
  };
}

export function normalizeModel(raw: RawModelApi): T3kModel {
  const arch = raw.architecture_version;
  return {
    id: Number(raw.id ?? 0),
    name: raw.name ?? '',
    size: raw.size ?? '',
    model_url: raw.model_url ?? '',
    architecture_version: arch !== null && arch !== undefined && String(arch) !== '' ? String(arch) : null,
  };
}

export function buildSearchQueryString(req: T3kFeedQuery): string {
  const qs = new URLSearchParams();
  qs.set('page', String(Math.max(1, req.page)));
  qs.set('page_size', String(Math.min(50, Math.max(5, req.pageSize ?? 20))));
  qs.set('format', req.format);
  qs.set('sort', req.sort);
  if (req.query.trim()) qs.set('query', req.query.trim());
  if (req.format === 'nam') {
    if (req.gear !== 'all') qs.set('gears', req.gear);
    if (req.a2Only) qs.set('architecture', '2');
  }
  return qs.toString();
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return base64UrlEncode(new Uint8Array(digest));
}

function defaultWebRedirectUri(): string {
  if (typeof window === 'undefined') return 'http://localhost:3001';
  return `${window.location.origin}${window.location.pathname}`;
}

function readWebConfig(): T3kConfig {
  const fallback: T3kConfig = {
    publishableKey: DEFAULT_T3K_PUBLISHABLE_KEY,
    redirectUri: defaultWebRedirectUri(),
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_WEB_CONFIG);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<T3kConfig>;
    return {
      publishableKey: parsed.publishableKey?.trim() || fallback.publishableKey,
      redirectUri: parsed.redirectUri?.trim() || fallback.redirectUri,
    };
  } catch {
    return fallback;
  }
}

function writeWebConfig(cfg: T3kConfig): T3kConfig {
  const defaultRedirect = defaultWebRedirectUri();
  const clean: T3kConfig = {
    publishableKey: cfg.publishableKey.trim() || DEFAULT_T3K_PUBLISHABLE_KEY,
    redirectUri: cfg.redirectUri.trim() || defaultRedirect,
  };
  try {
    if (
      clean.publishableKey === DEFAULT_T3K_PUBLISHABLE_KEY &&
      clean.redirectUri === defaultRedirect
    ) {
      window.localStorage.removeItem(STORAGE_WEB_CONFIG);
    } else {
      window.localStorage.setItem(STORAGE_WEB_CONFIG, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

function writePendingOAuthState(state: string): void {
  try {
    window.localStorage.setItem(
      STORAGE_WEB_PENDING_STATE,
      JSON.stringify({ state, ts: Date.now() }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function clearPendingOAuthState(): void {
  try {
    window.localStorage.removeItem(STORAGE_WEB_PENDING_STATE);
  } catch {
    // Ignore
  }
}

function matchesPendingOAuthState(state: string | null): boolean {
  if (!state) return false;
  try {
    const raw = window.localStorage.getItem(STORAGE_WEB_PENDING_STATE);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { state?: unknown; ts?: unknown };
    if (typeof parsed.state !== 'string' || typeof parsed.ts !== 'number') return false;
    if (Date.now() - parsed.ts > PENDING_STATE_TTL_MS) {
      clearPendingOAuthState();
      return false;
    }
    return parsed.state === state;
  } catch {
    return false;
  }
}

function readWebTokens(): WebTokens | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_WEB_TOKENS);
    return raw ? (JSON.parse(raw) as WebTokens) : null;
  } catch {
    return null;
  }
}

function writeWebTokens(tokens: WebTokens): void {
  try {
    window.localStorage.setItem(STORAGE_WEB_TOKENS, JSON.stringify(tokens));
  } catch {
    // Ignore storage quota errors
  }
}

function clearWebTokens(): void {
  try {
    window.localStorage.removeItem(STORAGE_WEB_TOKENS);
  } catch {
    // Ignore
  }
}

/**
 * Call once at startup in `src/main.tsx`. If the current page load is a TONE3000 OAuth popup
 * callback (`?code=...&state=...`), relays the params back to the opener, scrubs OAuth query
 * params from browser history, and attempts to close the popup.
 */
export function handleWebOAuthCallbackIfPresent(): boolean {
  if (typeof window === 'undefined' || isTauriRuntime()) return false;
  const params = new URLSearchParams(window.location.search);
  const hasOAuth = params.has('code') || params.has('error') || params.get('canceled') === 'true';
  if (!hasOAuth) return false;
  const isPopup =
    window.name === OAUTH_CHANNEL ||
    Boolean(window.opener) ||
    matchesPendingOAuthState(params.get('state'));
  if (!isPopup) return false;

  const payload = {
    type: 'gt_t3k_oauth_callback',
    code: params.get('code'),
    state: params.get('state'),
    error: params.get('error'),
    tone_id: params.get('tone_id'),
    canceled: params.get('canceled') === 'true',
  };

  // Scrub OAuth parameters from the URL so codes/errors do not linger in browser history.
  scrubOAuthQueryParams();

  try {
    window.opener?.postMessage(payload, window.location.origin);
  } catch {
    // Opener may be detached; BroadcastChannel handles it below.
  }
  try {
    const bc = new BroadcastChannel(OAUTH_CHANNEL);
    bc.postMessage(payload);
    bc.close();
  } catch {
    // BroadcastChannel unavailable
  }
  window.close();
  return true;
}

async function exchangeWebAuthCode(params: {
  code: string;
  verifier: string;
  redirectUri: string;
  clientId: string;
  signal?: AbortSignal;
}): Promise<WebTokens> {
  const tokenRes = await fetch(`${T3K_API_ORIGIN}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: params.signal,
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      code_verifier: params.verifier,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`TONE3000 token exchange failed (HTTP ${tokenRes.status}). Check your Redirect URI.`);
  }
  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    expires_at: Date.now() + tokenData.expires_in * 1000,
  };
}

/**
 * Completes a mobile-web / PWA same-tab PKCE redirect callback if one is pending.
 * Exchanges the authorization code for tokens, restores the previous hash route,
 * queues a one-shot modal resume payload, and returns `true` so `main.tsx` mounts the app.
 */
export async function completePendingWebOAuthRedirectIfPresent(): Promise<boolean> {
  if (typeof window === 'undefined' || isTauriRuntime()) return false;
  if (window.name === OAUTH_CHANNEL || Boolean(window.opener)) return false;

  const params = new URLSearchParams(window.location.search);
  const hasOAuth = params.has('code') || params.has('error') || params.get('canceled') === 'true';
  if (!hasOAuth) return false;

  const tx = readPendingRedirectTx();
  if (!tx) return false;

  clearPendingRedirectTx();
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  const toneIdRaw = params.get('tone_id');
  const canceled = params.get('canceled') === 'true';
  scrubOAuthQueryParams(tx.returnHash);

  if (state !== tx.state) {
    writePendingModalResume({
      format: tx.format,
      selectedToneId: null,
      authError: 'OAuth state mismatch — please try signing in again.',
    });
    return true;
  }
  if (canceled) {
    writePendingModalResume({
      format: tx.format,
      selectedToneId: null,
      authError: 'Sign-in canceled.',
    });
    return true;
  }
  if (error) {
    writePendingModalResume({
      format: tx.format,
      selectedToneId: null,
      authError: `TONE3000 sign-in error: ${error}`,
    });
    return true;
  }
  if (!code) {
    writePendingModalResume({
      format: tx.format,
      selectedToneId: null,
      authError: 'Missing authorization code from TONE3000.',
    });
    return true;
  }

  try {
    const tokens = await exchangeWebAuthCode({
      code,
      verifier: tx.verifier,
      redirectUri: tx.redirectUri,
      clientId: tx.clientId,
    });
    writeWebTokens(tokens);
    const selectedToneId = toneIdRaw && /^\d+$/.test(toneIdRaw) ? Number(toneIdRaw) : null;
    writePendingModalResume({
      format: tx.format,
      selectedToneId,
      authError: null,
    });
  } catch (err) {
    writePendingModalResume({
      format: tx.format,
      selectedToneId: null,
      authError: err instanceof Error ? err.message : String(err),
    });
  }
  return true;
}

/** Validates a TONE3000 API path or HTTPS download URL and indicates whether Bearer auth is allowed. */
export function resolveValidatedT3kUrl(urlOrPath: string): { url: string; attachBearer: boolean } {
  const trimmed = urlOrPath.trim();
  if (!trimmed) {
    throw new Error('Missing TONE3000 URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, T3K_API_ORIGIN);
  } catch (err) {
    throw new Error(`Invalid TONE3000 URL: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS TONE3000 URL (${parsed.protocol}).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Blocked TONE3000 URL with embedded credentials.');
  }
  return {
    url: parsed.toString(),
    attachBearer: parsed.origin === T3K_API_ORIGIN,
  };
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

async function webRefreshTokens(refreshToken: string, clientId: string): Promise<WebTokens> {
  if (refreshInFlight) return refreshInFlight;
  const gen = webAuthGeneration;
  const latestStored = readWebTokens();
  const effectiveRefreshToken = latestStored?.refresh_token || refreshToken;
  const promise = (async () => {
    const res = await fetch(`${T3K_API_ORIGIN}/api/v1/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: effectiveRefreshToken,
        client_id: clientId,
      }),
    });
    if (res.status === 400 || res.status === 401) {
      if (gen === webAuthGeneration) clearWebTokens();
      throw new Error('TONE3000 session expired. Please sign in again.');
    }
    if (!res.ok) throw new Error(`TONE3000 token refresh failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
    const next: WebTokens = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + data.expires_in * 1000,
    };
    if (gen !== webAuthGeneration) {
      throw new Error('Signed out of TONE3000.');
    }
    writeWebTokens(next);
    return next;
  })();

  refreshInFlight = promise;
  try {
    return await promise;
  } finally {
    if (refreshInFlight === promise) {
      refreshInFlight = null;
    }
  }
}

async function webAuthedFetch(urlOrPath: string, init?: RequestInit): Promise<Response> {
  const { url: fullUrl, attachBearer } = resolveValidatedT3kUrl(urlOrPath);
  const cfg = readWebConfig();
  let tokens = readWebTokens();
  if (!tokens) throw new Error('Not signed in to TONE3000.');
  if (attachBearer && Date.now() + REFRESH_MARGIN_MS >= tokens.expires_at) {
    tokens = await webRefreshTokens(tokens.refresh_token, cfg.publishableKey);
  }

  const buildHeaders = (accessToken: string): HeadersInit | undefined => {
    if (!attachBearer) return init?.headers;
    return { ...init?.headers, Authorization: `Bearer ${accessToken}` };
  };

  let res = await fetch(fullUrl, {
    ...init,
    headers: buildHeaders(tokens.access_token),
  });
  if (attachBearer && res.status === 401) {
    const latest = readWebTokens();
    const retryTokens =
      latest && latest.access_token !== tokens.access_token
        ? latest
        : await webRefreshTokens(latest?.refresh_token ?? tokens.refresh_token, cfg.publishableKey);
    res = await fetch(fullUrl, {
      ...init,
      headers: buildHeaders(retryTokens.access_token),
    });
  }
  if (res.status === 429) {
    throw new Error('TONE3000 rate limit reached — wait a moment and try again.');
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).trim().slice(0, 180);
    throw new Error(text ? `TONE3000 HTTP ${res.status}: ${text}` : `TONE3000 returned HTTP ${res.status}.`);
  }
  return res;
}

async function runWebOAuthPopup(
  extra: Record<string, string> = {},
  options: { mode?: 'sign_in' | 'select_tone'; format?: T3kFormatFilter } = {},
): Promise<{ user: T3kUser; toneId: string | null }> {
  // Cancel any in-flight popup flow so concurrent sign-ins never race.
  activeWebAuthCancel?.();

  const cfg = readWebConfig();
  if (!cfg.publishableKey) throw new Error('Enter your TONE3000 publishable key (t3k_pub_...) first.');
  if (cfg.publishableKey.startsWith('t3k_cs_')) {
    throw new Error('Use the Publishable Key (t3k_pub_...), never the Secret Key (t3k_cs_...).');
  }

  const preferSameTabRedirect = shouldUseSameTabOAuthRedirect();
  // Open the popup synchronously before async SHA-256 so desktop browsers preserve user gesture.
  const popup = preferSameTabRedirect
    ? null
    : window.open('about:blank', OAUTH_CHANNEL, 'width=520,height=720,resizable=yes,scrollbars=yes');

  const gen = webAuthGeneration;
  const verifier = base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = await sha256Base64Url(verifier);

  const url = new URL(`${T3K_API_ORIGIN}/api/v1/oauth/authorize`);
  url.searchParams.set('client_id', cfg.publishableKey);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);

  // Mobile browsers, installed PWAs, and popup-blocked desktop browsers use same-tab PKCE redirect.
  if (!popup) {
    writePendingRedirectTx({
      state,
      verifier,
      redirectUri: cfg.redirectUri,
      clientId: cfg.publishableKey,
      returnHash: window.location.hash || '#/rig-builder',
      mode: options.mode ?? 'sign_in',
      format: options.format ?? 'nam',
      ts: Date.now(),
    });
    window.location.assign(url.toString());
    return new Promise<{ user: T3kUser; toneId: string | null }>((_resolve, reject) => {
      activeWebAuthCancel = () => {
        clearPendingRedirectTx();
        activeWebAuthCancel = null;
        reject(new Error('Sign-in canceled.'));
      };
    });
  }

  writePendingOAuthState(state);
  try {
    popup.location.replace(url.toString());
  } catch {
    popup.location.href = url.toString();
  }

  const callback = await new Promise<{
    code: string | null;
    state: string | null;
    error: string | null;
    tone_id: string | null;
    canceled: boolean;
  }>((resolve, reject) => {
    let settled = false;
    const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(OAUTH_CHANNEL) : null;
    let cancelFn: (() => void) | null = null;
    const cleanup = () => {
      window.removeEventListener('message', onMsg);
      bc?.close();
      window.clearInterval(pollClosed);
      window.clearTimeout(timeoutId);
      clearPendingOAuthState();
      if (activeWebAuthCancel === cancelFn) {
        activeWebAuthCancel = null;
      }
    };
    cancelFn = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore cross-origin close errors
      }
      reject(new Error('Sign-in canceled.'));
    };
    activeWebAuthCancel = cancelFn;

    const handlePayload = (data: unknown) => {
      if (settled || !data || typeof data !== 'object') return;
      const d = data as Record<string, unknown>;
      if (d.type !== 'gt_t3k_oauth_callback') return;
      settled = true;
      cleanup();
      resolve({
        code: typeof d.code === 'string' ? d.code : null,
        state: typeof d.state === 'string' ? d.state : null,
        error: typeof d.error === 'string' ? d.error : null,
        tone_id: typeof d.tone_id === 'string' ? d.tone_id : null,
        canceled: Boolean(d.canceled),
      });
    };
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin === window.location.origin) handlePayload(ev.data);
    };
    window.addEventListener('message', onMsg);
    if (bc) bc.onmessage = (ev) => handlePayload(ev.data);
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore cross-origin close errors
      }
      reject(new Error('TONE3000 sign-in timed out. Check the pop-up window or API Settings and try again.'));
    }, WEB_OAUTH_TIMEOUT_MS);
    const pollClosed = window.setInterval(() => {
      if (!settled && popup.closed) {
        settled = true;
        cleanup();
        reject(new Error('Sign-in window closed before completing.'));
      }
    }, 400);
  });

  if (callback.state !== state) throw new Error('OAuth state mismatch — please try signing in again.');
  if (callback.canceled) throw new Error('Sign-in canceled.');
  if (callback.error) throw new Error(`TONE3000 sign-in error: ${callback.error}`);
  if (!callback.code) throw new Error('Missing authorization code from TONE3000.');

  const exchangeAbort = new AbortController();
  const cancelExchange = () => exchangeAbort.abort();
  activeWebAuthCancel = cancelExchange;

  try {
    const tokens = await exchangeWebAuthCode({
      code: callback.code,
      verifier,
      redirectUri: cfg.redirectUri,
      clientId: cfg.publishableKey,
      signal: exchangeAbort.signal,
    });
    if (gen !== webAuthGeneration || exchangeAbort.signal.aborted) {
      throw new Error('Sign-in canceled.');
    }
    writeWebTokens(tokens);

    const userRes = await webAuthedFetch('/api/v1/user', { signal: exchangeAbort.signal });
    const user = (await userRes.json()) as T3kUser;
    return { user, toneId: callback.tone_id };
  } catch (err) {
    if (exchangeAbort.signal.aborted) {
      throw new Error('Sign-in canceled.', { cause: err });
    }
    throw err;
  } finally {
    if (activeWebAuthCancel === cancelExchange) {
      activeWebAuthCancel = null;
    }
  }
}

export async function getT3kStatus(): Promise<T3kStatus> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kStatus>('t3k_status');
  }
  const config = readWebConfig();
  if (!readWebTokens()) return { config, signedIn: false, user: null };
  try {
    const res = await webAuthedFetch('/api/v1/user');
    const user = (await res.json()) as T3kUser;
    return { config, signedIn: true, user };
  } catch {
    return { config, signedIn: false, user: null };
  }
}

export async function updateT3kConfig(config: T3kConfig): Promise<T3kConfig> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kConfig>('t3k_update_config', { config });
  }
  return writeWebConfig(config);
}

export async function signInT3k(): Promise<T3kUser> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kUser>('t3k_sign_in');
  }
  const { user } = await runWebOAuthPopup();
  return user;
}

export async function cancelT3kSignIn(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeTauri('t3k_cancel_sign_in');
    return;
  }
  activeWebAuthCancel?.();
}

export async function signOutT3k(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeTauri('t3k_sign_out');
    return;
  }
  webAuthGeneration += 1;
  activeWebAuthCancel?.();
  refreshInFlight = null;
  clearWebTokens();
}

export async function selectToneInBrowserT3k(format: T3kFormatFilter): Promise<T3kSelectedToneResult> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kSelectedToneResult>('t3k_select_tone', { format });
  }
  const { user, toneId } = await runWebOAuthPopup(
    {
      prompt: 'select_tone',
      format,
      preview: 'true',
    },
    { mode: 'select_tone', format },
  );
  if (!toneId || !/^\d+$/.test(toneId)) return { user, tone: null, models: [] };
  const toneRes = await webAuthedFetch(`/api/v1/tones/${toneId}`);
  const tone = normalizeTone((await toneRes.json()) as RawToneApi);
  const models = await fetchT3kModels(tone.id, tone.a2_models_count > 0);
  return { user, tone, models };
}

/** Fetches a single tone and its models by ID (used to resume web `select_tone` redirects). */
export async function fetchT3kToneWithModels(
  toneId: number,
): Promise<{ tone: T3kTone; models: T3kModel[] }> {
  const toneRes = await webAuthedFetch(`/api/v1/tones/${toneId}`);
  const tone = normalizeTone((await toneRes.json()) as RawToneApi);
  const models = await fetchT3kModels(tone.id, tone.a2_models_count > 0);
  return { tone, models };
}

export async function fetchT3kFeed(query: T3kFeedQuery): Promise<T3kPaginatedTones> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kPaginatedTones>('t3k_fetch_feed', { query });
  }
  if (query.tab === 'trending' || query.tab === 'latest') {
    const res = await webAuthedFetch(`/api/v1/tones/${query.tab}`);
    const body = (await res.json()) as { data?: RawToneApi[] };
    const tones = (body.data ?? []).map(normalizeTone);
    return { data: tones, page: 1, total_pages: 1, total: tones.length };
  }
  if (query.tab === 'favorites' || query.tab === 'downloaded') {
    const endpoint = query.tab === 'favorites' ? 'favorited' : 'downloaded';
    const qs = new URLSearchParams({ page: String(Math.max(1, query.page)), page_size: '20' });
    if (query.query.trim()) qs.set('query', query.query.trim());
    const res = await webAuthedFetch(`/api/v1/tones/${endpoint}?${qs.toString()}`);
    const body = (await res.json()) as { data?: RawToneApi[]; page?: number; total_pages?: number; total?: number };
    return {
      data: (body.data ?? []).map(normalizeTone),
      page: body.page ?? 1,
      total_pages: Math.max(1, body.total_pages ?? 1),
      total: body.total ?? 0,
    };
  }
  const res = await webAuthedFetch(`/api/v1/tones/search?${buildSearchQueryString(query)}`);
  const body = (await res.json()) as { data?: RawToneApi[]; page?: number; total_pages?: number; total?: number };
  return {
    data: (body.data ?? []).map(normalizeTone),
    page: body.page ?? 1,
    total_pages: Math.max(1, body.total_pages ?? 1),
    total: body.total ?? 0,
  };
}

export async function fetchT3kModels(toneId: number, includeA2: boolean): Promise<T3kModel[]> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kModel[]>('t3k_fetch_models', { toneId, includeA2 });
  }
  const seen = new Set<number>();
  const out: T3kModel[] = [];
  const firstRes = await webAuthedFetch(`/api/v1/models?tone_id=${toneId}&page=1&page_size=50`);
  const first = (await firstRes.json()) as { data?: RawModelApi[] };
  for (const raw of first.data ?? []) {
    const m = normalizeModel(raw);
    if (!seen.has(m.id)) {
      seen.add(m.id);
      out.push(m);
    }
  }
  if (includeA2) {
    try {
      const a2Res = await webAuthedFetch(`/api/v1/models?tone_id=${toneId}&architecture=2&page=1&page_size=50`);
      const a2 = (await a2Res.json()) as { data?: RawModelApi[] };
      for (const raw of a2.data ?? []) {
        const m = normalizeModel(raw);
        if (!seen.has(m.id)) {
          seen.add(m.id);
          out.push(m);
        }
      }
    } catch {
      // Non-fatal if A2 listing fails
    }
  }
  return out;
}

export async function toggleT3kFavorite(toneId: number, favorite: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invokeTauri<boolean>('t3k_toggle_favorite', { toneId, favorite });
  }
  await webAuthedFetch(`/api/v1/tones/${toneId}/favorite`, { method: favorite ? 'PUT' : 'DELETE' });
  return favorite;
}

export async function downloadT3kModelBytes(modelUrl: string): Promise<ArrayBuffer> {
  const trimmed = modelUrl.trim();
  if (!trimmed) {
    throw new Error('This TONE3000 model does not have a download URL.');
  }
  if (isTauriRuntime()) {
    const file = await invokeTauri<{ bytesBase64: string }>('t3k_download_model', { modelUrl: trimmed });
    const bytes = base64ToBytes(file.bytesBase64);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  const res = await webAuthedFetch(trimmed);
  return res.arrayBuffer();
}
