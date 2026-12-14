import { isMobileUserAgent } from './runtimeCapabilities';

const STORAGE_WEB_REDIRECT_TX = 'gt_t3k_oauth_redirect_tx';
const STORAGE_WEB_RESUME = 'gt_t3k_oauth_resume';
const REDIRECT_TX_TTL_MS = 600_000;
const RESUME_TTL_MS = 120_000;

export interface PendingWebRedirectTx {
  readonly state: string;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly returnHash: string;
  readonly mode: 'sign_in' | 'select_tone';
  readonly format: 'nam' | 'ir';
  readonly ts: number;
}

export interface PendingT3kModalResume {
  readonly format: 'nam' | 'ir';
  readonly selectedToneId: number | null;
  readonly authError: string | null;
  readonly ts: number;
}

/** Returns true when running in a mobile browser or standalone installed PWA where popups fail. */
export function shouldUseSameTabOAuthRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  if (isMobileUserAgent()) return true;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  } catch {
    // Ignore matchMedia errors in restricted environments
  }
  const nav = typeof navigator !== 'undefined' ? (navigator as { standalone?: boolean }) : null;
  return Boolean(nav?.standalone);
}

/** Persists a pending PKCE same-tab redirect transaction before navigating away to TONE3000. */
export function writePendingRedirectTx(tx: PendingWebRedirectTx): void {
  try {
    window.localStorage.setItem(STORAGE_WEB_REDIRECT_TX, JSON.stringify(tx));
  } catch {
    // Ignore storage quota errors
  }
}

/** Reads an unexpired same-tab redirect transaction, clearing expired or corrupt entries. */
export function readPendingRedirectTx(): PendingWebRedirectTx | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_WEB_REDIRECT_TX);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingWebRedirectTx>;
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.verifier !== 'string' ||
      typeof parsed.redirectUri !== 'string' ||
      typeof parsed.clientId !== 'string' ||
      typeof parsed.ts !== 'number'
    ) {
      clearPendingRedirectTx();
      return null;
    }
    if (Date.now() - parsed.ts > REDIRECT_TX_TTL_MS) {
      clearPendingRedirectTx();
      return null;
    }
    return {
      state: parsed.state,
      verifier: parsed.verifier,
      redirectUri: parsed.redirectUri,
      clientId: parsed.clientId,
      returnHash: typeof parsed.returnHash === 'string' ? parsed.returnHash : '#/rig-builder',
      mode: parsed.mode === 'select_tone' ? 'select_tone' : 'sign_in',
      format: parsed.format === 'ir' ? 'ir' : 'nam',
      ts: parsed.ts,
    };
  } catch {
    clearPendingRedirectTx();
    return null;
  }
}

/** Removes any stored same-tab OAuth redirect transaction. */
export function clearPendingRedirectTx(): void {
  try {
    window.localStorage.removeItem(STORAGE_WEB_REDIRECT_TX);
  } catch {
    // Ignore storage errors
  }
}

/** Records a one-shot resume instruction so Rig Builder re-opens Tone3000Modal after redirect. */
export function writePendingModalResume(resume: Omit<PendingT3kModalResume, 'ts'>): void {
  try {
    window.sessionStorage.setItem(
      STORAGE_WEB_RESUME,
      JSON.stringify({ ...resume, ts: Date.now() }),
    );
  } catch {
    // Ignore storage errors
  }
}

/** Reads a fresh post-redirect resume payload without deleting it (React StrictMode-safe). */
export function peekPendingT3kModalResume(): PendingT3kModalResume | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_WEB_RESUME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingT3kModalResume>;
    if (typeof parsed.ts !== 'number' || Date.now() - parsed.ts > RESUME_TTL_MS) {
      window.sessionStorage.removeItem(STORAGE_WEB_RESUME);
      return null;
    }
    return {
      format: parsed.format === 'ir' ? 'ir' : 'nam',
      selectedToneId: typeof parsed.selectedToneId === 'number' ? parsed.selectedToneId : null,
      authError: typeof parsed.authError === 'string' ? parsed.authError : null,
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}

/** Removes any stored one-shot post-redirect resume payload. */
export function clearPendingT3kModalResume(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORAGE_WEB_RESUME);
  } catch {
    // Ignore storage errors
  }
}

/** Consumes and clears the one-shot post-redirect resume payload if fresh. */
export function consumePendingT3kModalResume(): PendingT3kModalResume | null {
  const resume = peekPendingT3kModalResume();
  if (resume) {
    clearPendingT3kModalResume();
  }
  return resume;
}

/** Scrubs OAuth query parameters from the browser address bar and optionally restores a hash route. */
export function scrubOAuthQueryParams(restoreHash?: string): void {
  try {
    const cleanUrl = new URL(window.location.href);
    for (const key of ['code', 'state', 'error', 'tone_id', 'canceled']) {
      cleanUrl.searchParams.delete(key);
    }
    const targetHash =
      restoreHash && restoreHash.startsWith('#') ? restoreHash : cleanUrl.hash;
    window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + targetHash);
  } catch {
    // Ignore history API restrictions
  }
}
