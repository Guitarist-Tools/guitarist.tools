import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import { indexOrganization } from '../../domain/exerciseOrganization';
import { hiddenExerciseIds } from '../../domain/exerciseLibrary';
import { getStudies } from '../../domain/studies';
import { THEME_PREFERENCES } from '../../domain/types';
import { resolveActiveTodayWorkout } from '../../domain/todayWorkout';
import { SCALE_EXPLORER_NAV_TO, isSameNavTarget } from '../../domain/toolsNav';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { useTheme } from '../../state/useTheme';
import {
  isUiScaleSupported,
  resetUiScale,
  zoomInUiScale,
  zoomOutUiScale,
} from '../../state/uiScale';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { isMacKeyboard } from '../../utils/keyboardShortcuts';
import { ModalDialog } from '../ui/Primitives';
import styles from './CommandPalette.module.css';

const COARSE_POINTER_QUERY = '(pointer: coarse)';
const PALETTE_SHORTCUT_LABEL = isMacKeyboard ? '⌘K' : 'Ctrl+K';

function subscribeCoarsePointer(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia(COARSE_POINTER_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function getCoarsePointerSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(COARSE_POINTER_QUERY).matches;
}

interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  icon: string;
  keywords: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Global Cmd/Ctrl+K quick command palette for keyboard-first navigation and studio actions.
 */
export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  if (!open) return null;
  return <CommandPaletteContent open={open} onClose={onClose} />;
}

function CommandPaletteContent({ open, onClose }: CommandPaletteProps) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const { data, setPracticeProfile, setWorkspaceInstrument } = usePractice();
  const mode = useWorkspaceMode();
  const { preference, setPreference } = useTheme();
  const { guardAction } = useNavigationGuard();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const shouldScrollActiveRef = useRef(false);
  const listboxId = useId();
  const isCoarsePointer = useSyncExternalStore(
    subscribeCoarsePointer,
    getCoarsePointerSnapshot,
    () => false,
  );

  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = (to: string) => {
      onClose();
      if (isSameNavTarget(to, location.pathname, location.search)) return;
      guardAction(() => navigate(to));
    };

    const activeToday = resolveActiveTodayWorkout(data, mode.instrument.id);
    const navGroup = t('palette.group.navigate');
    const actionGroup = t('palette.group.action');
    const appearanceGroup = t('palette.group.appearance');
    const caged = mode.availablePositionMasks.includes('caged') ? 'caged' : '';
    const hidden = hiddenExerciseIds(data.exerciseVisibility);
    const organization = indexOrganization(data.exerciseOrganization);
    const list: PaletteCommand[] = [
      { id: 'nav-today', label: t('palette.goToday'), group: navGroup, icon: 'play_circle', keywords: 'home daily practice today', run: () => go('/') },
      { id: 'nav-exercises', label: t('palette.goExercises'), group: navGroup, icon: 'graphic_eq', keywords: mode.state.profile === 'advanced' ? 'studies exercises' : `gallop bend legato ${caged} heatmap exercises`, run: () => go('/exercises') },
      { id: 'nav-builder', label: t('palette.goBuilder'), group: navGroup, icon: 'tune', keywords: 'workouts routines drag drop builder', run: () => go('/workouts') },
      { id: 'nav-tabs', label: t('palette.goTabs'), group: navGroup, icon: 'queue_music', keywords: 'guitar pro editor pdf musicxml tabs', run: () => go('/tabs') },
      { id: 'nav-chords', label: t('nav.chords'), group: navGroup, icon: 'grid_on', keywords: 'chords harmony sequence voicings inversions jazz slash polychords', run: () => go('/chords') },
      { id: 'nav-stats', label: t('palette.goStats'), group: navGroup, icon: 'bar_chart', keywords: 'streak history bpm analytics statistics', run: () => go('/statistics') },
      { id: 'nav-rig', label: t('palette.goRig'), group: navGroup, icon: 'settings_input_component', keywords: 'amp nam pedalboard stompbox cab ir rig', run: () => go('/rig-builder') },
      { id: 'nav-songs', label: t('palette.goSongs'), group: navGroup, icon: 'album', keywords: 'stems tracks extraction recording songs', run: () => go('/track-extraction') },
      ...(data.experimentalAiJam && !getRuntimeCapabilities().isMobileNativeApp
        ? [
            {
              id: 'nav-jam',
              label: t('palette.goJam'),
              group: navGroup,
              icon: 'auto_awesome',
              keywords: 'ai jam magenta mrt3 accompaniment bass drums backing experimental',
              run: () => go('/jam'),
            },
          ]
        : []),
      { id: 'nav-tools', label: t('palette.goTools'), group: navGroup, icon: 'straighten', keywords: `${caged} fretboard scale explorer metronome tuner tools`, run: () => go('/tools') },
      { id: 'nav-scale-explorer', label: t('palette.goScaleExplorer'), group: navGroup, icon: 'piano', keywords: 'scale explorer modes symmetric pentatonic bebop fretboard', run: () => go(SCALE_EXPLORER_NAV_TO) },
      { id: 'nav-settings', label: t('palette.goSettings'), group: navGroup, icon: 'settings', keywords: 'tuning backup json theme markers inlays gemini api language settings mode', run: () => go('/settings') },
      {
        id: 'act-toggle-profile',
        label: mode.state.profile === 'advanced' ? t('palette.switchClassic') : t('palette.switchAdvanced'),
        group: actionGroup,
        icon: 'tune',
        keywords: 'classic advanced scale explorer mode theory profile',
        run: () => {
          onClose();
          guardAction(() =>
            setPracticeProfile(mode.state.profile === 'advanced' ? 'classic' : 'advanced'),
          );
        },
      },
      {
        id: 'act-toggle-instrument',
        label: mode.state.instrument === 'bass' ? t('palette.switchGuitar') : t('palette.switchBass'),
        group: actionGroup,
        icon: 'music_note',
        keywords: 'guitar bass instrument mode switch workspace',
        run: () => {
          onClose();
          guardAction(() =>
            setWorkspaceInstrument(mode.state.instrument === 'bass' ? 'guitar' : 'bass'),
          );
        },
      },
      {
        id: 'act-new-routine',
        label: t('palette.newRoutine'),
        group: actionGroup,
        icon: 'add',
        keywords: 'workout builder new',
        run: () => go('/workouts?new=1'),
      },
      ...(isUiScaleSupported()
        ? [
            {
              id: 'act-zoom-in',
              label: t('palette.zoomIn'),
              group: appearanceGroup,
              icon: 'zoom_in',
              keywords: 'zoom in scale bigger larger font ui interface',
              run: () => {
                zoomInUiScale({ showHud: true });
                onClose();
              },
            },
            {
              id: 'act-zoom-out',
              label: t('palette.zoomOut'),
              group: appearanceGroup,
              icon: 'zoom_out',
              keywords: 'zoom out scale smaller compact font ui interface',
              run: () => {
                zoomOutUiScale({ showHud: true });
                onClose();
              },
            },
            {
              id: 'act-zoom-reset',
              label: t('palette.zoomReset'),
              group: appearanceGroup,
              icon: 'restart_alt',
              keywords: 'zoom reset 100% default scale ui interface',
              run: () => {
                resetUiScale({ showHud: true });
                onClose();
              },
            },
          ]
        : []),
      {
        id: 'act-new-study',
        label: t('study.new'),
        group: actionGroup,
        icon: 'add',
        keywords: 'compose study exercise',
        run: () => go('/exercises?edit=new'),
      },
      ...getStudies(data.studies ?? [], mode, t)
        .filter(study => !hidden.has(study.id))
        .map(study => ({
          id: `study-${study.id}`,
          label: study.title,
          group: t('nav.exercises'),
          icon: 'music_note',
          keywords: organization.keywords(study.id),
          run: () => go(`/exercises?tab=${encodeURIComponent(study.id)}`),
        })),
      ...THEME_PREFERENCES.filter((theme) => theme !== preference).map((theme) => ({
        id: `act-theme-${theme}`,
        label: t('palette.useTheme', { name: t(`settings.appearance.${theme}`) }),
        group: appearanceGroup,
        icon: 'palette',
        keywords: `theme color scheme ${theme}`,
        run: () => {
          setPreference(theme);
          onClose();
        },
      })),
    ];

    if (activeToday && activeToday.blocks.length > 0) {
      list.unshift({
        id: 'act-start-today',
        label: t('palette.startToday', { name: activeToday.name }),
        group: actionGroup,
        icon: 'play_arrow',
        keywords: 'begin practice run routine',
        run: () => go(`/session/${activeToday.id}`),
      });
    }

    return list;
  }, [
    data,
    guardAction,
    location.pathname,
    location.search,
    mode,
    navigate,
    onClose,
    preference,
    setPracticeProfile,
    setPreference,
    setWorkspaceInstrument,
    t,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) ||
        cmd.group.toLowerCase().includes(q) ||
        cmd.keywords.toLowerCase().includes(q),
    );
  }, [commands, query]);

  const safeIdx = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;
  const activeCommand = filtered[safeIdx] ?? null;

  useEffect(() => {
    if (!shouldScrollActiveRef.current || !activeCommand) return;
    shouldScrollActiveRef.current = false;
    optionRefs.current.get(activeCommand.id)?.scrollIntoView({ block: 'nearest' });
  }, [activeCommand, safeIdx]);

  const handleClose = () => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  };

  const runCommand = (cmd: PaletteCommand) => {
    setQuery('');
    setActiveIndex(0);
    cmd.run();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        shouldScrollActiveRef.current = true;
        setActiveIndex((i) => (i + 1) % filtered.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        shouldScrollActiveRef.current = true;
        setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeCommand) {
        runCommand(activeCommand);
      }
    }
  };

  return (
    <ModalDialog
      open={open}
      title={t('palette.title')}
      scrollMode="inner"
      onClose={handleClose}
      footer={
        isCoarsePointer ? undefined : (
          <div className={styles.hintRow}>
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> {t('palette.hintNavigate')} · <kbd>Enter</kbd> {t('palette.hintSelect')} · <kbd>Esc</kbd> {t('palette.hintClose')}
            </span>
            <span>
              <kbd>{PALETTE_SHORTCUT_LABEL}</kbd>
            </span>
          </div>
        )
      }
    >
      <div className={styles.searchWrap}>
        <span className="material-symbols-outlined" aria-hidden="true">
          search
        </span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={filtered.length > 0}
          aria-controls={filtered.length > 0 ? listboxId : undefined}
          aria-activedescendant={activeCommand ? `${listboxId}-opt-${activeCommand.id}` : undefined}
          className={styles.searchInput}
          placeholder={t('palette.placeholder')}
          aria-label={t('palette.placeholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
        />
      </div>

      {filtered.length === 0 ? (
        <div className={styles.empty} role="status" aria-live="polite">
          {t('palette.noResults')}
        </div>
      ) : (
        <ul id={listboxId} className={styles.list} role="listbox" aria-label={t('palette.title')}>
          {filtered.map((cmd, idx) => (
            <li
              key={cmd.id}
              id={`${listboxId}-opt-${cmd.id}`}
              ref={(el) => {
                if (el) {
                  optionRefs.current.set(cmd.id, el);
                } else {
                  optionRefs.current.delete(cmd.id);
                }
              }}
              role="option"
              aria-selected={idx === safeIdx}
              className={`${styles.itemBtn} ${idx === safeIdx ? styles.itemActive : ''}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand(cmd)}
            >
              <span className={styles.itemLeft}>
                <span className="material-symbols-outlined" aria-hidden="true">
                  {cmd.icon}
                </span>
                <span>{cmd.label}</span>
              </span>
              <span className={styles.itemGroup}>{cmd.group}</span>
            </li>
          ))}
        </ul>
      )}
    </ModalDialog>
  );
}
