import { isTauriRuntime } from './nativeRhythmBridge';

export const T3K_API_ORIGIN = 'https://www.tone3000.com';
/** Public OAuth 2.0 `client_id` for guitarist.tools (never a secret key). */
export const DEFAULT_T3K_PUBLISHABLE_KEY =
  (import.meta.env.VITE_T3K_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  't3k_pub_GEG4qamWMa7h0NwM8zLG_Q3qTlYyW1yr';

const LEGACY_WEB_STORAGE_KEYS = [
  'gt_t3k_web_tokens',
  'gt_t3k_web_config',
  'gt_t3k_oauth_pending_state',
  'gt_t3k_oauth_redirect_tx',
  'gt_t3k_oauth_resume',
] as const;

const NATIVE_ONLY_ERROR =
  'TONE3000 sign-in and browsing require the native Guitarist Tools desktop or mobile app.';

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

export type Tone3000PlacementTarget = 'amp' | 'pre-pedal' | 'post-pedal' | 'ir';

/** Resolves the smart default rig slot for a TONE3000 tone based on its format and equipment metadata. */
export function getTone3000DefaultPlacement(
  tone: Pick<T3kTone, 'format' | 'gear'>,
): Tone3000PlacementTarget {
  if (isToneIr(tone)) return 'ir';
  const gear = tone.gear.toLowerCase();
  if (gear === 'pedal') return 'pre-pedal';
  if (gear === 'outboard') return 'post-pedal';
  return 'amp';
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
  const archStr = arch === null || arch === undefined ? '' : String(arch).trim();
  return {
    id: Number(raw.id ?? 0),
    name: raw.name ?? '',
    size: raw.size ?? '',
    model_url: raw.model_url ?? '',
    architecture_version: archStr.length > 0 ? archStr : null,
  };
}

export function buildSearchQueryString(req: T3kFeedQuery): string {
  const qs = new URLSearchParams();
  qs.set('page', String(Math.max(1, req.page)));
  qs.set('page_size', String(Math.min(50, Math.max(1, req.pageSize ?? 20))));
  qs.set('sort', req.sort);
  qs.set('format', req.format);
  if (req.query.trim()) qs.set('query', req.query.trim());
  if (req.format === 'nam') {
    if (req.gear !== 'all') qs.set('gears', req.gear);
    if (req.a2Only) qs.set('architecture', '2');
  }
  return qs.toString();
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Removes any legacy TONE3000 web OAuth entries from browser storage on static web hosts. */
export function clearLegacyWebTone3000Storage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_WEB_STORAGE_KEYS) {
      window.localStorage?.removeItem(key);
      window.sessionStorage?.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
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

function requireNativeRuntime(): void {
  if (!isTauriRuntime()) {
    throw new Error(NATIVE_ONLY_ERROR);
  }
}

export async function getT3kStatus(): Promise<T3kStatus> {
  if (isTauriRuntime()) {
    return invokeTauri<T3kStatus>('t3k_status');
  }
  clearLegacyWebTone3000Storage();
  return {
    config: { publishableKey: DEFAULT_T3K_PUBLISHABLE_KEY, redirectUri: '' },
    signedIn: false,
    user: null,
  };
}

export async function updateT3kConfig(config: T3kConfig): Promise<T3kConfig> {
  requireNativeRuntime();
  return invokeTauri<T3kConfig>('t3k_update_config', { config });
}

export async function signInT3k(): Promise<T3kUser> {
  requireNativeRuntime();
  return invokeTauri<T3kUser>('t3k_sign_in');
}

export async function cancelT3kSignIn(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauri('t3k_cancel_sign_in');
}

export async function signOutT3k(): Promise<void> {
  if (isTauriRuntime()) {
    await invokeTauri('t3k_sign_out');
    return;
  }
  clearLegacyWebTone3000Storage();
}

export async function selectToneInBrowserT3k(format: T3kFormatFilter): Promise<T3kSelectedToneResult> {
  requireNativeRuntime();
  return invokeTauri<T3kSelectedToneResult>('t3k_select_tone', { format });
}

export async function fetchT3kFeed(query: T3kFeedQuery): Promise<T3kPaginatedTones> {
  requireNativeRuntime();
  return invokeTauri<T3kPaginatedTones>('t3k_fetch_feed', { query });
}

export async function fetchT3kModels(toneId: number, includeA2: boolean): Promise<T3kModel[]> {
  requireNativeRuntime();
  return invokeTauri<T3kModel[]>('t3k_fetch_models', { toneId, includeA2 });
}

export async function toggleT3kFavorite(toneId: number, favorite: boolean): Promise<boolean> {
  requireNativeRuntime();
  return invokeTauri<boolean>('t3k_toggle_favorite', { toneId, favorite });
}

export async function downloadT3kModelBytes(modelUrl: string): Promise<ArrayBuffer> {
  const trimmed = modelUrl.trim();
  if (!trimmed) {
    throw new Error('This TONE3000 model does not have a download URL.');
  }
  requireNativeRuntime();
  const file = await invokeTauri<{ bytesBase64: string }>('t3k_download_model', { modelUrl: trimmed });
  const bytes = base64ToBytes(file.bytesBase64);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
