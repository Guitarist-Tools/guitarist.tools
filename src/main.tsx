import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { isTauriRuntime } from './audio/nativeRhythmBridge';
import { handleWebOAuthCallbackIfPresent } from './audio/tone3000Client';
import './styles/index.css';
import App from './App';

const rootEl = document.getElementById('root');
if (handleWebOAuthCallbackIfPresent()) {
  if (rootEl) {
    const msg = document.createElement('p');
    msg.style.padding = '2rem';
    msg.style.fontFamily = 'system-ui, sans-serif';
    msg.textContent = 'TONE3000 authentication complete. You may close this window.';
    rootEl.replaceChildren(msg);
  }
} else if (rootEl) {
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
