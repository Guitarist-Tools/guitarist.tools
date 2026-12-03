import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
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
import { EXERCISE_MAP } from '../data/exercises';
import {
  EXERCISE_CATEGORIES,
  getGroupedInteractiveExercises,
  INTERACTIVE_EXERCISES,
  parseExerciseTabParam,
  parseRhythmPatternParam,
  type ExerciseTabId,
} from '../domain/exercisesCatalog';
import type { Subdivision } from '../domain/types';
import { usePractice } from '../state/store';
import styles from './ExercisesPage.module.css';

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
      {mergedCagedConfig && (
        <Card>
          <CagedStepper
            key={drillMode}
            config={mergedCagedConfig}
            initialDrillMode={drillMode}
            hideModeSwitch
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
  const [searchParams, setSearchParams] = useSearchParams();
  const { isDesktopApp } = getRuntimeCapabilities();
  const [railCollapsed, setRailCollapsed] = useState(false);

  const activeTab = parseExerciseTabParam(searchParams.get('tab'));
  const rawPatternParam = searchParams.get('pattern');
  const initialPattern = rawPatternParam ? parseRhythmPatternParam(rawPatternParam) : undefined;

  const grouped = useMemo(() => getGroupedInteractiveExercises(), []);
  const activeSpec =
    INTERACTIVE_EXERCISES.find((ex) => ex.id === activeTab) ?? INTERACTIVE_EXERCISES[0]!;
  const activeCategory =
    EXERCISE_CATEGORIES.find((c) => c.id === activeSpec.category) ?? EXERCISE_CATEGORIES[0]!;

  const handleTabChange = (nextTab: ExerciseTabId) => {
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
  };

  return (
    <div className={`${styles.shell} ${railCollapsed ? styles.shellRailCollapsed : ''}`}>
      {/* Compact mobile / narrow-screen grouped selector */}
      <div className={styles.mobileBar}>
        <label className={styles.mobilePicker}>
          <span className="sr-only">Choose practice exercise</span>
          <select
            value={activeTab}
            onChange={(e) => handleTabChange(e.target.value as ExerciseTabId)}
            aria-label="Practice exercise"
          >
            {grouped.map(({ category, exercises }) => (
              <optgroup key={category.id} label={category.label}>
                {exercises.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>

      {/* Scalable categorized desktop sidebar rail */}
      {!railCollapsed && (
        <aside className={styles.rail} aria-label="Practice exercises">
          <div className={styles.railHeader}>
            <span className={styles.railTitle}>Exercises</span>
            <button
              type="button"
              className={styles.railCollapseBtn}
              onClick={() => setRailCollapsed(true)}
              aria-label="Collapse exercises sidebar"
              title="Collapse sidebar for focus mode"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                left_panel_close
              </span>
            </button>
          </div>

          <nav className={styles.railGroups}>
            {grouped.map(({ category, exercises }) => (
              <div key={category.id} className={styles.railGroup}>
                <div className={styles.railGroupLabel}>{category.label}</div>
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
                          <span className={styles.railItemLabel}>{ex.label}</span>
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
                aria-label="Show exercises sidebar"
                title="Show exercises sidebar"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  left_panel_open
                </span>
                <span>Exercises</span>
              </button>
            )}
            <span className={styles.kicker}>
              {activeCategory.label} · {isDesktopApp ? 'Low-Latency Audio' : 'Real-Time Mic'}
            </span>
          </div>
          <h1 className={styles.title}>{activeSpec.label}</h1>
          <p className={styles.subtitle}>{activeSpec.description}</p>
        </header>

        <div className={styles.panel}>{renderExercisePanel[activeTab]()}</div>
      </div>
    </div>
  );
}
