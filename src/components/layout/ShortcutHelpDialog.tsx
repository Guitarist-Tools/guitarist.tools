import { Fragment } from 'react';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { useI18n } from '../../i18n/useI18n';
import { isUiScaleSupported } from '../../state/uiScale';
import { desktopHistoryShortcuts, isMacKeyboard } from '../../utils/keyboardShortcuts';
import { TAB_SHORTCUT_GROUPS } from '../tabBuilder/tabEditorShortcuts';
import { ModalDialog } from '../ui/Primitives';
import type { ShortcutScope } from './shortcutHelpContext';
import styles from './ShortcutHelpDialog.module.css';

interface ShortcutGroup {
  title: string;
  items: readonly { keys: string; label: string; desktopOnly?: boolean }[];
}

function formatModifiers(text: string) {
  return isMacKeyboard ? text : text.replaceAll('⌘', 'Ctrl+').replaceAll('⇧', 'Shift+').replaceAll('⌥', 'Alt+');
}

function renderShortcutTokens(formattedKeys: string) {
  const parts = formattedKeys.split(' / ');
  return parts.map((token, idx) => (
    <Fragment key={`${token}-${idx}`}>
      {idx > 0 && <span className={styles.shortcutSeparator}>/</span>}
      <kbd>{token}</kbd>
    </Fragment>
  ));
}

export default function ShortcutHelpDialog({ scopes, onClose }: {
  scopes: readonly ShortcutScope[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { isDesktopApp, isMobileNativeApp } = getRuntimeCapabilities();
  const history = isDesktopApp && !isMobileNativeApp ? desktopHistoryShortcuts(scopes.includes('mixer')) : null;
  const scaleSupported = isUiScaleSupported();
  const zoomKeys = isMacKeyboard ? '⌘+ / ⌘−' : 'Ctrl + / Ctrl −';
  const zoomWheelKeys = isMacKeyboard ? 'Ctrl + Scroll / ⌘ + Scroll' : 'Ctrl + Scroll';
  const groups: ShortcutGroup[] = [{
    title: t('shortcuts.general'),
    items: [
      { keys: '?', label: t('shortcuts.title') },
      { keys: '⌘K', label: t('nav.quickJump') },
      { keys: '⌘\\', label: t('shortcuts.sidebar'), desktopOnly: true },
      ...(history ? [{
        keys: `${history.back.title} / ${history.forward.title}`,
        label: `${t('common.back')} / ${t('nav.forward')}`,
      }] : []),
      ...(scaleSupported
        ? [
            { keys: zoomKeys, label: t('shortcuts.uiZoom') },
            { keys: '⌘0', label: t('shortcuts.uiZoomReset') },
            { keys: zoomWheelKeys, label: t('shortcuts.uiZoomWheel') },
          ]
        : []),
      { keys: 'Esc', label: t('common.close') },
    ],
  }];
  const playPause = { keys: 'Space', label: `${t('common.play')} / ${t('common.pause')}` };
  const editor = scopes.includes('editor');
  for (const scope of scopes) {
    switch (scope) {
      case 'editor':
        groups.push(
          ...TAB_SHORTCUT_GROUPS.map((group) => ({
            title: t(group.titleKey),
            items: group.items.map((item) => ({
              keys: item.keys,
              label: t(item.labelKey),
            })),
          })),
        );
        break;
      case 'metronome':
      case 'drill':
        groups.push({ title: t(scope === 'drill' ? 'nav.exercises' : 'tools.metronome'), items: [
          { keys: 'Space', label: `${t('common.start')} / ${t('common.stop')}` },
        ] });
        break;
      case 'study':
        groups.push({ title: t('nav.exercises'), items: [playPause] });
        break;
      case 'transcription':
        groups.push({ title: t('transcription.title'), items: [playPause] });
        break;
      case 'player':
        groups.push({ title: t('nav.tabs'), items: [playPause] });
        break;
      case 'song':
        groups.push({ title: t('nav.songs'), items: [playPause] });
        break;
      case 'callResponse':
        groups.push({ title: t('nav.exercises'), items: [{ keys: 'Space', label: t('shortcuts.tapResponse') }] });
        break;
      case 'mixer':
        groups.push({ title: t('nav.songs'), items: [
          playPause,
          { keys: 'L', label: t('common.loop') },
          { keys: 'M', label: t('shortcuts.markerAdd') },
          { keys: '1–9', label: t('shortcuts.markerJump') },
          { keys: '⌥← / ⌥→', label: t('shortcuts.section') },
          { keys: '+ / −', label: t('shortcuts.zoom') },
          { keys: '0', label: t('shortcuts.zoomReset') },
          { keys: '[ / ]', label: t('common.speed') },
          { keys: '⌥↓ / ⌥↑', label: t('songs.pitch') },
        ] });
        break;
    }
  }
  return (
    // Keep the dialog's native Tab, scrolling, and Escape behavior. Screen bindings
    // on window must not play audio or edit the score behind this dialog.
    <div onKeyDown={(event) => event.stopPropagation()}>
      <ModalDialog open title={t('shortcuts.title')} onClose={onClose} size={editor ? 'xl' : 'md'}>
        <div className={`${styles.shortcutsGrid} ${editor ? styles.editorGroups : ''}`}>
          {groups.map((group) => (
            <section key={group.title} className={styles.shortcutGroup}>
              <h3 className={styles.shortcutGroupTitle}>{group.title}</h3>
              <dl className={styles.shortcutList}>
                {group.items.map((item) => (
                  <div key={`${item.keys}-${item.label}`} className={`${styles.shortcutRow} ${item.desktopOnly ? styles.desktopOnly : ''}`}>
                    <dt className={styles.shortcutLabel}>{formatModifiers(item.label)}</dt>
                    <dd className={styles.shortcutKeys}>{renderShortcutTokens(formatModifiers(item.keys))}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </ModalDialog>
    </div>
  );
}
