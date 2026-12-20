import { TrainerMetronome } from '../metronome/TrainerMetronome';
import type { RegisterMetronomeTransport } from '../metronome/MetronomeDeck';
import { fourBeatPattern } from '../../audio/trainerPulse';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MetronomeEngine, type MetronomeTickInfo } from '../../audio/metronome';
import {
  advancedHeatmapMetrics,
  normalizeAdvancedHeatmapSettings,
  resolveAdvancedHeatmap,
  type AdvancedHeatmapSettings,
} from '../../domain/advancedHeatmap';
import type { ScaleExplorerPrefs } from '../../domain/exercisePrefs';
import { computePositionFretWindow, type NeckPositionMask } from '../../domain/fretboardModel';
import {
  buildUnifiedHeatmapSnapshot,
  createUnifiedHeatmapNoteGetter,
  ScaleHeatmapSession,
} from '../../domain/scaleHeatmap';
import { METRONOME_BPM_RANGE } from '../../domain/studioMetronome';
import { formatTuningSummary } from '../../domain/tuning';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { LivePitchReadoutLeaf } from './LivePitchReadout';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { AdvancedHarmonicControls } from '../fretboard/AdvancedExplorerControls';
import { ExplorerRadioGroup } from '../fretboard/ExplorerRadioGroup';
import { positionMaskLabel } from '../fretboard/positionMaskLabel';
import { Fretboard } from '../fretboard/Fretboard';
import explorer from '../fretboard/FretboardExplorer.module.css';
import { BpmInput } from '../tabs/BpmInput';
import { MobileDisclosure } from '../ui/MobileDisclosure';
import { Button, Card } from '../ui/Primitives';
import styles from './AdvancedHeatmap.module.css';

const POSITIONS: readonly AdvancedHeatmapSettings['positionMask'][] = [
  'full-neck', '3nps', 'horizontal', 'berklee', 'fret-range',
];

interface AdvancedHeatmapFieldsProps {
  readonly value: AdvancedHeatmapSettings;
  readonly onChange: (next: AdvancedHeatmapSettings) => void;
}

/** The same controls edit saved studies, workout settings and temporary practice variations. */
export const AdvancedHeatmapFields = memo(function AdvancedHeatmapFields({
  value, onChange,
}: AdvancedHeatmapFieldsProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { effectiveFretCount: numFrets } = useWorkspaceMode();
  const { mask, positionCount, positionIndex } = resolveAdvancedHeatmap(
    value, data.guitarTuning.stringCount, numFrets,
  );
  const update = (patch: Partial<ScaleExplorerPrefs>) =>
    onChange(normalizeAdvancedHeatmapSettings({ ...value, ...patch }));

  return (
    <div className={styles.fields}>
      <div className={explorer.categoryWrap}>
        <ExplorerRadioGroup<ScaleExplorerPrefs['category']>
          ariaLabel={t('tools.scaleExplorer')}
          options={[
            { value: 'families', label: t('explorer.cat.families') },
            { value: 'symmetric', label: t('explorer.cat.symmetric') },
            { value: 'pentatonic', label: t('explorer.cat.pentatonic') },
            { value: 'bebop-blues', label: t('explorer.cat.bebopBlues') },
          ]}
          value={value.category}
          onChange={(category) => update({ category })}
        />
      </div>
      <AdvancedHarmonicControls explorer={value} onUpdateExplorer={update} />
      <div className={explorer.controlBar}>
        <ExplorerRadioGroup
          ariaLabel={t('explorer.position')}
          options={POSITIONS.map((kind) => ({
            value: kind, label: positionMaskLabel(kind, data.workspaceMode?.profile ?? 'classic', t),
          }))}
          value={value.positionMask}
          onChange={(positionMask) => update({ positionMask, positionIndex: 0 })}
        />
        {(mask.kind === '3nps' || mask.kind === 'berklee' || mask.kind === 'horizontal') && (
          <ExplorerRadioGroup
            ariaLabel={mask.kind === 'horizontal' ? t('bass.drill.stringLabel') : `${t('explorer.position')} #`}
            options={Array.from({ length: positionCount }, (_, i) => ({
              value: i,
              label: mask.kind === 'horizontal' ? `${i + 1}–${i + 2}` : String(i + 1),
            }))}
            value={positionIndex}
            onChange={(index) => update({ positionIndex: index })}
          />
        )}
        {mask.kind === 'fret-range' && (
          <div className={explorer.rangeInputs}>
            <select
              aria-label={t('builder.baseFret')}
              value={mask.minFret}
              onChange={(e) => update({ fretMin: Number(e.target.value) })}
            >
              {Array.from({ length: Math.min(20, numFrets - 3) + 1 }, (_, f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <span>–</span>
            <select
              aria-label={t('heatmap.lastFret')}
              value={mask.maxFret}
              onChange={(e) => update({ fretMin: mask.minFret, fretMax: Number(e.target.value) })}
            >
              {Array.from({ length: numFrets - mask.minFret - 2 }, (_, i) => i + mask.minFret + 3)
                .map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        )}
      </div>
    </div>
  );
});

function positionDetail(mask: NeckPositionMask): string {
  switch (mask.kind) {
    case 'horizontal':
      return mask.stringIndices.map((index) => index + 1).join('–');
    case 'fret-range':
      return `${mask.minFret}–${mask.maxFret}`;
    case '3nps':
    case 'berklee':
      return String(mask.positionIndex + 1);
    default:
      return '';
  }
}

interface AdvancedHeatmapProps {
  readonly settings: AdvancedHeatmapSettings;
  readonly bpm?: number;
  readonly workoutContext?: WorkoutContext;
  readonly onPlayingChange?: (playing: boolean) => void;
  readonly onRegisterTransport?: RegisterMetronomeTransport;
}

export const AdvancedHeatmap = memo(function AdvancedHeatmap({
  settings,
  bpm,
  workoutContext,
  onPlayingChange,
  onRegisterTransport,
}: AdvancedHeatmapProps) {
  const { t } = useI18n();
  const { data } = usePractice();
  const { instrument, effectiveFretCount: numFrets } = useWorkspaceMode();
  const tuning = data.guitarTuning;
  const [value, setValue] = useState(settings);
  const { collection, mask, itemId } = useMemo(
    () => resolveAdvancedHeatmap(value, tuning.stringCount, numFrets),
    [value, tuning.stringCount, numFrets],
  );
  const [listening, setListening] = useState(false);
  const [take, setTake] = useState(0);
  const [counts, setCounts] = useState<Readonly<Record<number, number>>>({});
  const session = useRef(new ScaleHeatmapSession());
  const pitch = useLivePitch(listening, {
    subscribeOnly: true,
    onPickOnset: (atMs) => session.current.recordOnset(atMs),
    onPitchSample: (midi, atMs, frequency) => {
      if (!Number.isInteger(midi) || midi < 0 || midi > 127) return;
      if (session.current.recordPitchSample(midi, atMs, frequency)) {
        setCounts(session.current.getCountsByMidi());
      }
    },
  });
  const clickRef = useRef<MetronomeEngine | null>(null);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const suppressNextStopNotifyRef = useRef(false);
  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);
  const [clickPattern, setClickPattern] = useState<MetronomeMaterial>();
  const [pulse, setPulse] = useState<MetronomeTickInfo>();
  const [playing, setPlaying] = useState(false);
  const [tempo, setTempo] = useState(() =>
    bpm !== undefined && Number.isFinite(bpm)
      ? Math.round(Math.min(METRONOME_BPM_RANGE.max, Math.max(METRONOME_BPM_RANGE.min, bpm)))
      : data.exercisePrefs.tools.metronomeBpm,
  );
  const clickMetrics = useRef<{ bpm?: number; peakBpm?: number }>({});
  const snapshot = useMemo(
    () => buildUnifiedHeatmapSnapshot(counts, collection, value.accidentalStyle),
    [counts, collection, value.accidentalStyle],
  );
  const getNote = useMemo(() => createUnifiedHeatmapNoteGetter({
    collection, mask, tuning, numFrets, snapshot, freePlay: true,
    labelMode: value.labelMode,
    accidentalStyle: value.accidentalStyle,
  }), [collection, mask, tuning, numFrets, snapshot, value.labelMode, value.accidentalStyle]);
  const fretWindow = useMemo(
    () => computePositionFretWindow(collection, mask, tuning, numFrets),
    [collection, mask, tuning, numFrets],
  );
  const position = `${positionMaskLabel(value.positionMask, data.workspaceMode?.profile ?? 'classic', t)} ${positionDetail(mask)}`.trim();
  const sessionKey = useMemo(() => JSON.stringify([
    collection.selection, mask, instrument.id, tuning.midiNotes, numFrets, workoutContext?.workoutId, take,
  ]), [collection, mask, instrument.id, tuning.midiNotes, numFrets, workoutContext?.workoutId, take]);

  usePracticeActivityTracker({
    isActive: pitch.isListening || playing,
    spec: {
      source: 'exercise',
      category: 'fretboard',
      exerciseType: 'scale-heatmap',
      itemId,
      title: t('exercises.tab.scaleHeatmap'),
      subtitle: collection.displayTitle,
      route: '/exercises?tab=scale-heatmap',
      ...workoutContext,
    },
    sessionKey,
    getMetrics: () => ({
      ...advancedHeatmapMetrics(snapshot),
      ...clickMetrics.current,
      usedGuitarInput: snapshot.totalPlayed > 0 || pitch.isListening,
      detail: `${collection.displayTitle} · ${position} · ${formatTuningSummary(tuning, data.savedTunings)}`,
    }),
    onSessionReset: () => {
      session.current.reset();
      setCounts({});
      clickMetrics.current = {};
    },
  });

  useEffect(() => {
    const click = new MetronomeEngine();
    clickRef.current = click;
    click.onTick = info => {
      if (info.studioTick !== undefined) {
        setPulse((prev) =>
          prev?.barIndex === info.barIndex && prev?.studioTick === info.studioTick ? prev : info,
        );
      }
    };
    click.onStop = () => {
      setPulse(undefined);
      setPlaying(false);
      if (suppressNextStopNotifyRef.current) {
        suppressNextStopNotifyRef.current = false;
        return;
      }
      onPlayingChangeRef.current?.(false);
    };
    return () => {
      const wasPlaying = click.isPlaying;
      click.onStop = null;
      click.stop();
      if (wasPlaying) {
        onPlayingChangeRef.current?.(false);
      }
      clickRef.current = null;
    };
  }, []);
  useEffect(() => {
    const click = clickRef.current;
    if (!click) return;
    click.setTempo(tempo);
    click.setSoundType(clickPattern?.sound ?? data.metronomeSound);
    click.setStudioPattern(fourBeatPattern(clickPattern));
    click.setSubdivision(data.metronomeSubdivision);
    if (playing) {
      clickMetrics.current = { bpm: tempo, peakBpm: Math.max(clickMetrics.current.peakBpm ?? 0, tempo) };
    }
  }, [tempo, clickPattern, data.metronomeSound, data.metronomeSubdivision, playing, sessionKey]);

  const setMetronomePlaying = useCallback((next: boolean, notifyParent: boolean) => {
    const click = clickRef.current;
    if (!click) return;
    if (next) {
      if (click.isPlaying) return;
      click.start();
      if (!click.isPlaying) return;
      setPlaying(true);
      if (notifyParent) {
        onPlayingChangeRef.current?.(true);
      }
    } else {
      if (!click.isPlaying) return;
      suppressNextStopNotifyRef.current = !notifyParent;
      click.stop();
    }
  }, []);

  const toggleMetronome = useCallback(() => {
    const click = clickRef.current;
    if (!click) return;
    setMetronomePlaying(!click.isPlaying, true);
  }, [setMetronomePlaying]);

  useEffect(() => {
    if (!onRegisterTransport) return;
    onRegisterTransport((next) => setMetronomePlaying(next, false));
    return () => onRegisterTransport(null);
  }, [onRegisterTransport, setMetronomePlaying]);

  useScreenShortcuts('metronome', toggleMetronome);

  return (
    <Card className={styles.panel}>
      <div className={styles.header}>
        <div>
          <h2 className={explorer.explorerTitle}>{collection.displayTitle}</h2>
          <p className={explorer.explorerSub}>{collection.formula} · {formatTuningSummary(tuning, data.savedTunings)}</p>
        </div>
        <div className={explorer.controlBar}>
          <BpmInput
            ariaLabel={`${t('common.tempo')} (BPM)`}
            value={tempo}
            {...METRONOME_BPM_RANGE}
            onChange={setTempo}
            className={styles.tempo}
          />
          <span>BPM</span>
          <Button
            icon={playing ? 'stop' : 'play_arrow'}
            aria-pressed={playing}
            onClick={toggleMetronome}
          >
            {t('tools.metronome')}
          </Button>
          <Button
            variant="primary"
            icon={listening ? 'mic_off' : 'mic'}
            onClick={() => {
              if (!listening) primeLivePitchAudioContext();
              setListening(!listening);
            }}
          >
            {listening ? t('heatmap.stopListening') : t('ui.detectNotes')}
          </Button>
          {listening && !pitch.error && (
            <LivePitchReadoutLeaf
              subscribeReadout={pitch.subscribeReadout}
              getReadout={pitch.getReadout}
              fallbackNoteName={pitch.noteName}
              fallbackFrequency={pitch.frequency}
              render={(readout) => (
                <span className={styles.live}>
                  {pitch.isConnecting ? t('settings.models.connecting') : readout.noteName ?? t('ui.listen')}
                </span>
              )}
            />
          )}
        </div>
      </div>
      {pitch.error && (
        <div className={explorer.controlBar} role="alert">
          {pitch.error}
          <Button onClick={pitch.retry}>{t('common.retry')}</Button>
        </div>
      )}
      <TrainerMetronome beats={4} pattern={clickPattern} onChange={setClickPattern}
        onClear={() => setClickPattern(undefined)}
        disabled={playing} bar={pulse?.barIndex} tick={pulse?.studioTick} />
      <MobileDisclosure label={t('tools.scaleExplorer')} summaryHint={position} icon="tune">
        <AdvancedHeatmapFields value={value} onChange={setValue} />
      </MobileDisclosure>
      <Fretboard
        getNote={getNote}
        tuning={tuning}
        numFrets={numFrets}
        gaugeOffset={instrument.stringGaugeOffset}
        focusFret={fretWindow ? Math.round((fretWindow[0] + fretWindow[1]) / 2) : undefined}
        activeFretWindow={fretWindow}
        ariaLabel={`${t('exercises.tab.scaleHeatmap')} · ${collection.displayTitle}`}
        leftHanded={data.leftHandedMode}
      />
      <div className={styles.summary}>
        <span>{t('heatmap.notes')} <strong>{snapshot.totalPlayed}</strong></span>
        <span>{t('heatmap.degrees')} <strong>{snapshot.scaleDegreesHit}/{snapshot.scaleDegreesTotal}</strong></span>
        <Button
          variant="ghost"
          size="sm"
          icon="replay"
          disabled={!snapshot.totalPlayed}
          onClick={() => setTake((previous) => previous + 1)}
        >
          {t('common.reset')}
        </Button>
      </div>
      <ul className={styles.distribution} aria-label={t('heatmap.distribution')}>
        {snapshot.pitchClassStats.map((stat) => (
          <li key={stat.pitchClass}>
            <div><strong>{stat.noteName}</strong><span>{stat.interval}</span></div>
            <div><span>{stat.count}×</span><span>{stat.percent}%</span></div>
            <div className={styles.track} aria-hidden="true">
              <span style={{ inlineSize: `${stat.percent}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
});
