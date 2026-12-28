import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { isTauriRuntime } from './audio/nativeRhythmBridge';
import { ensureWebAudioPlaybackSession } from './audio/webAudioSession';
import './styles/index.css';
import App from './App';

ensureWebAudioPlaybackSession();

const LEGACY_WEB_T3K_KEYS = [
  'gt_t3k_web_tokens',
  'gt_t3k_web_config',
  'gt_t3k_oauth_pending_state',
  'gt_t3k_oauth_redirect_tx',
  'gt_t3k_oauth_resume',
] as const;

if (typeof window !== 'undefined' && !isTauriRuntime()) {
  try {
    for (const key of LEGACY_WEB_T3K_KEYS) {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in private browsing modes
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <HashRouter>
        <App />
      </HashRouter>
    </StrictMode>,
  );
}

if (!isTauriRuntime() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js');
  });
}
