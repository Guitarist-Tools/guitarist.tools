import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { BassDrillPanel } from '../components/bass/BassDrillPanel';
import { BendingDrill } from '../components/bending/BendingDrill';
import { OpenChordProgressionsDrill } from '../components/chords/OpenChordProgressionsDrill';
import { StrummingPatternsDrill } from '../components/chords/StrummingPatternsDrill';
import { CagedStepper, type CagedDrillMode } from '../components/fretboard/CagedStepper';
import { LegatoDrill } from '../components/legato/LegatoDrill';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { NativeCoreAudioSync } from '../components/rhythm/NativeCoreAudioSync';
import { CallResponseDrill } from '../components/rhythm/CallResponseDrill';
import { RhythmSyncMonitor } from '../components/rhythm/RhythmSyncMonitor';
import { Card } from '../components/ui/Primitives';
import { MobileDisclosure } from '../components/ui/MobileDisclosure';
import { EXERCISE_MAP } from '../data/exercises';
import {
  EXERCISE_CATEGORIES,
  getGroupedInteractiveExercisesForMode,
  INTERACTIVE_EXERCISES,
  parseRhythmPatternParam,
  resolveExerciseTabForMode,
  type ExerciseCategoryId,
  type ExerciseTabId,
} from '../domain/exercisesCatalog';
import type { Subdivision } from '../domain/types';
import type { TranslationKey } from '../i18n/locales/en';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import styles from './ExercisesPage.module.css';

const CATEGORY_KEYS: Readonly<Record<ExerciseCategoryId, TranslationKey>> = {
  chords: 'exercises.cat.chords',
  rhythm: 'exercises.cat.rhythm',
  lead: 'exercises.cat.lead',
  fretboard: 'exercises.cat.fretboard',
};

const EXERCISE_LABEL_KEYS: Readonly<Record<ExerciseTabId, TranslationKey>> = {
  'gallop-sync': 'exercises.tab.gallopSync',
  'call-response': 'exercises.tab.callResponse',
  'open-chords': 'exercises.tab.openChords',
  'barre-chords': 'exercises.tab.barreChords',
  strumming: 'exercises.tab.strumming',
  bending: 'exercises.tab.bending',
  legato: 'exercises.tab.legato',
  'caged-shapes': 'exercises.tab.cagedShapes',
  'scale-heatmap': 'exercises.tab.scaleHeatmap',
  'bass-patterns': 'exercises.tab.bassPatterns',
  'bass-arpeggios': 'exercises.tab.bassArpeggios',
  'bass-3nps': 'exercises.tab.bass3nps',
  'bass-horizontal': 'exercises.tab.bassHorizontal',
  'bass-berklee': 'exercises.tab.bassBerklee',
};

const EXERCISE_DESC_KEYS: Readonly<Record<ExerciseTabId, TranslationKey>> = {
  'gallop-sync': 'exercises.desc.gallopSync',
  'call-response': 'exercises.desc.callResponse',
  'open-chords': 'exercises.desc.openChords',
  'barre-chords': 'exercises.desc.barreChords',
  strumming: 'exercises.desc.strumming',
  bending: 'exercises.desc.bending',
  legato: 'exercises.desc.legato',
  'caged-shapes': 'exercises.desc.cagedShapes',
  'scale-heatmap': 'exercises.desc.scaleHeatmap',
  'bass-patterns': 'exercises.desc.bassPatterns',
  'bass-arpeggios': 'exercises.desc.bassArpeggios',
  'bass-3nps': 'exercises.desc.bass3nps',
  'bass-horizontal': 'exercises.desc.bassHorizontal',
  'bass-berklee': 'exercises.desc.bassBerklee',
};

interface CagedExercisePanelProps {
  readonly drillMode: CagedDrillMode;
}

function CagedExercisePanel({ drillMode }: CagedExercisePanelProps) {
  const {
    data,
    logBpm,
    rememberExerciseBpm,
    rememberExerciseSubdivision,
    setMetronomeSound,
  } = usePractice();
  const cagedWarmup = EXERCISE_MAP.get('warmup-caged-eminor');
  const defaultBpm = cagedWarmup?.defaultBpm ?? 210;
  const exerciseId = cagedWarmup?.id ?? 'warmup-caged-eminor';
  const savedCaged = data.exercisePrefs.caged;

  const [bpm, setBpm] = useState<number>(() => data.lastBpmByExercise[exerciseId] ?? defaultBpm);
  const [subdivision, setSubdivision] = useState<Subdivision>(
    () =>
      data.lastSubdivisionByExercise[exerciseId] ??
      data.metronomeSubdivision ??
      cagedWarmup?.subdivision ??
      1,
  );

  const mergedCagedConfig = cagedWarmup?.caged
    ? {
        ...cagedWarmup.caged,
        keyIndex: savedCaged.keyIndex,
        scaleType: savedCaged.scaleType,
        showPentatonic: savedCaged.showPentatonic,
        showChord: savedCaged.showChord,
        showBluesNote: savedCaged.showBluesNote,
      }
    : null;

  return (
    <div className={styles.cagedStack}>
      <MobileDisclosure
        label="Metronome"
        summaryHint={`${bpm} BPM`}
        icon="speed"
      >
        <MetronomeDeck
          bpm={bpm}
          subdivision={subdivision}
          soundType={data.metronomeSound}
          onBpmChange={(next) => {
            setBpm(next);
            rememberExerciseBpm(exerciseId, next);
          }}
          onSubdivisionChange={(next) => {
            setSubdivision(next);
            rememberExerciseSubdivision(exerciseId, next);
          }}
          onSoundChange={setMetronomeSound}
          onLogBpm={(loggedBpm, sub) => logBpm(exerciseId, loggedBpm, sub)}
          graduationBpm={cagedWarmup?.graduationBpm}
        />
      </MobileDisclosure>
      {mergedCagedConfig && (
        <Card>
          <CagedStepper
            key={drillMode}
            config={mergedCagedConfig}
            initialDrillMode={drillMode}
            hideModeSwitch
            bpm={bpm}
            autoListen
          />
        </Card>
      )}
    </div>
  );
}

/**
 * Standalone interactive Exercises hub organized with a scalable, collapsible categorized
 * navigation rail on desktop and a grouped `<optgroup>` switcher on narrow viewports.
 */
export default function ExercisesPage() {
  const { t } = useI18n();
  const { data, updateExercisePrefs, setWorkspaceInstrument } = usePractice();
  const mode = useWorkspaceMode();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const instParam = searchParams.get('instrument');
    if (instParam !== 'guitar' && instParam !== 'bass') return;
    if (mode.instrument.id !== instParam) {
      setWorkspaceInstrument(instParam);
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('instrument');
        return next;
      },
      { replace: true },
    );
  }, [searchParams, mode.instrument.id, setWorkspaceInstrument, setSearchParams]);
  const { isDesktopApp } = getRuntimeCapabilities();
  const exercisesNav = data.exercisePrefs.exercisesNav;
  const railCollapsed = exercisesNav.railCollapsed;
  const setRailCollapsed = (collapsed: boolean) =>
    updateExercisePrefs('exercisesNav', { railCollapsed: collapsed });

  const rawTabParam = searchParams.get('tab');
  const { tab: activeTab, outsideCurrentMode } = useMemo(
    () => resolveExerciseTabForMode(mode, rawTabParam, exercisesNav.lastTab),
    [mode, rawTabParam, exercisesNav.lastTab],
  );
  const rawPatternParam = searchParams.get('pattern');
  const initialPattern = rawPatternParam ? parseRhythmPatternParam(rawPatternParam) : undefined;

  const grouped = useMemo(() => getGroupedInteractiveExercisesForMode(mode), [mode]);
  const activeSpec =
    INTERACTIVE_EXERCISES.find((ex) => ex.id === activeTab) ?? INTERACTIVE_EXERCISES[0]!;
  const activeCategory =
    EXERCISE_CATEGORIES.find((c) => c.id === activeSpec.category) ?? EXERCISE_CATEGORIES[0]!;

  const handleTabChange = (nextTab: ExerciseTabId) => {
    updateExercisePrefs('exercisesNav', { lastTab: nextTab });
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', nextTab);
        if (nextTab !== 'gallop-sync') {
          next.delete('pattern');
        }
        return next;
      },
      { replace: true },
    );
  };

  const renderExercisePanel: Readonly<Record<ExerciseTabId, () => ReactNode>> = {
    'gallop-sync': () =>
      isDesktopApp ? (
        <NativeCoreAudioSync initialPatternId={initialPattern} />
      ) : (
        <RhythmSyncMonitor initialPatternId={initialPattern} />
      ),
    'call-response': () => <CallResponseDrill />,
    'open-chords': () => <OpenChordProgressionsDrill key="open-chords" mode="open" />,
    'barre-chords': () => <OpenChordProgressionsDrill key="barre-chords" mode="barre" />,
    strumming: () => <StrummingPatternsDrill />,
    bending: () => <BendingDrill />,
    legato: () => <LegatoDrill />,
    'caged-shapes': () => <CagedExercisePanel drillMode="shapes" />,
    'scale-heatmap': () => <CagedExercisePanel drillMode="heatmap" />,
    'bass-patterns': () => <BassDrillPanel key="bass-patterns" mode="patterns" />,
    'bass-arpeggios': () => <BassDrillPanel key="bass-arpeggios" mode="arpeggios" />,
    'bass-3nps': () => <BassDrillPanel key="bass-3nps" mode="3nps" />,
    'bass-horizontal': () => <BassDrillPanel key="bass-horizontal" mode="horizontal" />,
    'bass-berklee': () => <BassDrillPanel key="bass-berklee" mode="berklee" />,
  };

  return (
    <div className={`${styles.shell} ${railCollapsed ? styles.shellRailCollapsed : ''}`}>
      {/* Compact mobile / narrow-screen grouped selector */}
      <div className={styles.mobileBar}>
        <label className={styles.mobilePicker}>
          <span className="sr-only">{t('exercises.title')}</span>
          <select
            value={activeTab}
            onChange={(e) => handleTabChange(e.target.value as ExerciseTabId)}
            aria-label={t('exercises.title')}
          >
            {grouped.map(({ category, exercises }) => (
              <optgroup key={category.id} label={t(CATEGORY_KEYS[category.id])}>
                {exercises.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {t(EXERCISE_LABEL_KEYS[ex.id])}
                  </option>
                ))}
              </optgroup>
            ))}
            {outsideCurrentMode && (
              <optgroup label={t('exercises.outsideMode.group')}>
                <option value={activeSpec.id}>{t(EXERCISE_LABEL_KEYS[activeSpec.id])}</option>
              </optgroup>
            )}
          </select>
        </label>
      </div>

      {/* Scalable categorized desktop sidebar rail */}
      {!railCollapsed && (
        <aside className={styles.rail} aria-label={t('exercises.title')}>
          <div className={styles.railHeader}>
            <span className={styles.railTitle}>{t('exercises.title')}</span>
            <button
              type="button"
              className={styles.railCollapseBtn}
              onClick={() => setRailCollapsed(true)}
              aria-label={t('common.hide')}
              title={t('common.hide')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                left_panel_close
              </span>
            </button>
          </div>

          <nav className={styles.railGroups}>
            {grouped.map(({ category, exercises }) => (
              <div key={category.id} className={styles.railGroup}>
                <div className={styles.railGroupLabel}>{t(CATEGORY_KEYS[category.id])}</div>
                <ul className={styles.railList}>
                  {exercises.map((ex) => {
                    const isActive = ex.id === activeTab;
                    return (
                      <li key={ex.id}>
                        <button
                          type="button"
                          className={`${styles.railItem} ${isActive ? styles.railItemActive : ''}`}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => handleTabChange(ex.id)}
                        >
                          <span className="material-symbols-outlined" aria-hidden="true">
                            {ex.icon}
                          </span>
                          <span className={styles.railItemLabel}>{t(EXERCISE_LABEL_KEYS[ex.id])}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>
      )}

      {/* Active exercise workspace */}
      <div className={styles.main}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            {railCollapsed && (
              <button
                type="button"
                className={styles.railExpandBtn}
                onClick={() => setRailCollapsed(false)}
                aria-label={t('exercises.title')}
                title={t('exercises.title')}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  left_panel_open
                </span>
                <span>{t('exercises.title')}</span>
              </button>
            )}
            <span className={styles.kicker}>
              {t(CATEGORY_KEYS[activeCategory.id])} ·{' '}
              {isDesktopApp ? t('exercises.badge.lowLatency') : t('exercises.badge.realTimeMic')}
            </span>
          </div>
          <h1 className={styles.title}>{t(EXERCISE_LABEL_KEYS[activeSpec.id])}</h1>
          <p className={styles.subtitle}>{t(EXERCISE_DESC_KEYS[activeSpec.id])}</p>
        </header>

        {outsideCurrentMode && (
          <p className={styles.outsideModeBanner} role="status">
            {t('exercises.outsideMode.banner')}
          </p>
        )}

        <div className={styles.panel}>
          <Suspense fallback={<div aria-busy="true">{t('common.loading')}</div>}>
            {renderExercisePanel[activeTab]()}
          </Suspense>
        </div>
      </div>
    </div>
  );
}
