import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { isTauriRuntime } from './audio/nativeRhythmBridge';
import { renderLocalizedOAuthCompleteView } from './utils/oauthCallbackView';
import './styles/index.css';
import App from './App';

function mountApp(rootEl: HTMLElement): void {
  createRoot(rootEl).render(
    <StrictMode>
      <HashRouter>
        <App />
      </HashRouter>
    </StrictMode>,
  );
}

const rootEl = document.getElementById('root');
const oauthParams =
  typeof window !== 'undefined' && !isTauriRuntime()
    ? new URLSearchParams(window.location.search)
    : null;
const hasPotentialOAuthCallback = Boolean(
  oauthParams &&
    (oauthParams.has('code') ||
      oauthParams.has('error') ||
      oauthParams.get('canceled') === 'true'),
);

if (hasPotentialOAuthCallback && rootEl) {
  const oauthError = oauthParams?.get('error');
  const oauthCanceled = oauthParams?.get('canceled') === 'true';
  void import('./audio/tone3000Client')
    .then(async ({ completePendingWebOAuthRedirectIfPresent, handleWebOAuthCallbackIfPresent }) => {
      if (await completePendingWebOAuthRedirectIfPresent()) {
        mountApp(rootEl);
      } else if (handleWebOAuthCallbackIfPresent()) {
        void renderLocalizedOAuthCompleteView(rootEl, {
          error: oauthError,
          canceled: oauthCanceled,
        });
      } else {
        mountApp(rootEl);
      }
    })
    .catch(() => {
      mountApp(rootEl);
    });
} else if (rootEl) {
  mountApp(rootEl);
}

if (!isTauriRuntime() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js');
  });
}
