import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { readHistoryIdx } from '../../state/navigationGuardUtils';
import { blocksAppShortcut, desktopHistoryShortcuts, isMacKeyboard } from '../../utils/keyboardShortcuts';
import styles from './AppShell.module.css';

/** Share one keyboard handler and the same controls between the sidebar and narrow header. */
export function useDesktopHistory(enabled: boolean) {
  const { t } = useI18n();
  const { key, pathname } = useLocation();
  const navigate = useNavigate();
  const action = useNavigationType();
  const index = enabled ? readHistoryIdx(window.history.state) : null;
  // Older WebViews lack the Navigation API. Only PUSH discards the forward branch.
  const [offset] = useState(() => enabled ? window.history.length - 1 - (index ?? 0) : 0);
  const [range, setRange] = useState({ key, end: index ?? 0 });
  if (enabled && key !== range.key) {
    const end = action === 'PUSH' ? index ?? 0 : Math.max(range.end, index ?? 0);
    setRange({ key, end });
  }
  const navigation = enabled ? window.navigation : undefined;
  const back = index !== null && index > 0 && (!navigation?.currentEntry || navigation.canGoBack);
  // A rapid Back can arrive before a lazy route commits its new index.
  const forward = index !== null && (navigation?.currentEntry ? navigation.canGoForward :
    index < range.end || index + offset + 1 < window.history.length);

  const keys = desktopHistoryShortcuts(pathname);
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.shiftKey || blocksAppShortcut(event)) return;
      const { key, altKey, metaKey } = event;
      const modifier = isMacKeyboard ? metaKey && !altKey : altKey && !metaKey;
      const hardware = !metaKey && !altKey;
      const prev = (modifier && key === keys?.back.key) || (hardware && key === 'BrowserBack');
      const next = (modifier && key === keys?.forward.key) || (hardware && key === 'BrowserForward');
      if (!prev && !next) return;
      event.preventDefault();
      if (!event.repeat && (prev ? back : forward)) navigate(prev ? -1 : 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, keys, back, forward, navigate]);

  if (!enabled) return null;
  // Real history deltas go through the same popstate guard as browser navigation.
  return ([-1, 1] as const).map(delta => {
    const prev = delta < 0;
    const label = t(prev ? 'common.back' : 'nav.forward');
    const shortcut = prev ? keys?.back : keys?.forward;
    return (
      <button
        key={delta}
        type="button"
        className={styles.historyButton}
        disabled={prev ? !back : !forward}
        onClick={() => navigate(delta)}
        aria-label={label}
        title={shortcut ? `${label} (${shortcut.title})` : label}
        aria-keyshortcuts={shortcut?.aria}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {prev ? 'chevron_left' : 'chevron_right'}
        </span>
      </button>
    );
  });
}
