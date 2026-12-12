import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { isTauriRuntime } from './audio/nativeRhythmBridge';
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
  void import('./audio/tone3000Client')
    .then(({ handleWebOAuthCallbackIfPresent }) => {
      if (handleWebOAuthCallbackIfPresent()) {
        const msg = document.createElement('p');
        msg.style.padding = '2rem';
        msg.style.fontFamily = 'system-ui, sans-serif';
        msg.textContent = 'TONE3000 authentication complete. You may close this window.';
        rootEl.replaceChildren(msg);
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
