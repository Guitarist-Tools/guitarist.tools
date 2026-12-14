import type { TranslationKey } from '../../i18n/locales/en';

export interface TabShortcutGroupSpec {
  readonly titleKey: TranslationKey;
  readonly items: readonly { readonly keys: string; readonly labelKey: TranslationKey }[];
}

export const TAB_SHORTCUT_GROUPS: readonly TabShortcutGroupSpec[] = [
  {
    titleKey: 'tabShortcuts.group.nav',
    items: [
      { keys: '↑ ↓ ← →', labelKey: 'tabShortcuts.nav.move' },
      { keys: 'Shift + ← →', labelKey: 'tabShortcuts.nav.extend' },
      { keys: 'Tab / Shift+Tab', labelKey: 'tabShortcuts.nav.jumpBar' },
      { keys: 'Home / End', labelKey: 'tabShortcuts.nav.barEnds' },
      { keys: '⌘Home / ⌘End', labelKey: 'tabShortcuts.nav.songEnds' },
      { keys: '⌘A', labelKey: 'tabShortcuts.nav.selectAll' },
      { keys: 'Esc', labelKey: 'tabShortcuts.nav.clearSel' },
    ],
  },
  {
    titleKey: 'tabShortcuts.group.entry',
    items: [
      { keys: '0 – 9', labelKey: 'tabShortcuts.entry.fret' },
      { keys: '+ / -', labelKey: 'tabShortcuts.entry.duration' },
      { keys: '. / Shift+.', labelKey: 'tabShortcuts.entry.dotted' },
      { keys: '/', labelKey: 'tabShortcuts.entry.triplet' },
      { keys: 'R', labelKey: 'tabShortcuts.entry.rest' },
      { keys: 'L', labelKey: 'tabShortcuts.entry.tie' },
      { keys: 'Backspace / Del', labelKey: 'tabShortcuts.entry.clear' },
    ],
  },
  {
    titleKey: 'tabShortcuts.group.articulations',
    items: [
      { keys: 'H / P', labelKey: 'tabShortcuts.art.hp' },
      { keys: 'B / Shift+B', labelKey: 'tabShortcuts.art.bendWhammy' },
      { keys: 'S / Shift+S', labelKey: 'tabShortcuts.art.slideStaccato' },
      { keys: 'V / Shift+V', labelKey: 'tabShortcuts.art.vibrato' },
      { keys: 'T / G', labelKey: 'tabShortcuts.art.tapGrace' },
      { keys: 'M', labelKey: 'tabShortcuts.art.pm' },
      { keys: 'X / O / I', labelKey: 'tabShortcuts.art.deadGhostLr' },
      { keys: '; / Shift+;', labelKey: 'tabShortcuts.art.accentMarcato' },
      { keys: 'Y or N / K', labelKey: 'tabShortcuts.art.harmonics' },
      { keys: 'A', labelKey: 'tabShortcuts.art.chord' },
    ],
  },
  {
    titleKey: 'tabShortcuts.group.tools',
    items: [
      { keys: '⌘E', labelKey: 'tabShortcuts.tools.palette' },
      { keys: '⌘S', labelKey: 'tabShortcuts.tools.save' },
      { keys: 'F4', labelKey: 'tabShortcuts.tools.check' },
      { keys: 'Space', labelKey: 'tabShortcuts.tools.play' },
      { keys: '⌘C / ⌘X / ⌘V', labelKey: 'tabShortcuts.tools.clipboard' },
      { keys: '⌘Z / ⇧⌘Z / ⌘Y', labelKey: 'tabShortcuts.tools.undoRedo' },
      { keys: '⌥↑ / ⌥↓', labelKey: 'tabShortcuts.tools.shiftString' },
      { keys: '⇧⌥↑ / ⇧⌥↓', labelKey: 'tabShortcuts.tools.transpose' },
      { keys: 'Insert', labelKey: 'tabShortcuts.tools.rippleInsert' },
      { keys: '⌘Enter / ⌘D', labelKey: 'tabShortcuts.tools.barInsertDup' },
      { keys: '[ / ]', labelKey: 'tabShortcuts.tools.repeats' },
      { keys: '⇧M / ⇧T', labelKey: 'tabShortcuts.tools.labels' },
    ],
  },
];
