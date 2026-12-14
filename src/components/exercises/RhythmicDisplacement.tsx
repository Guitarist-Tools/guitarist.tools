import { useEffect, useRef, useState } from 'react';
import { displacementMeter, startDisplacementPlayer, type DisplacementFrame } from '../../audio/displacementPlayer';
import type { MetronomeMaterial } from '../../domain/studyTypes';
import {
  DEFAULT_DISPLACEMENT,
  GROUPINGS,
  phraseGroups,
  regroupPhrase,
  resizePhrase,
  SEVEN_EIGHT_RIFF,
  stepsPerBar,
  type DisplacementSettings,
  type PhraseMeter,
} from '../../domain/displacement';
import { countLabel, DisplacementScore, type PhraseStep, type StepResult } from '../../domain/displacementPlayback';
import { usePracticeActivityTracker, type WorkoutContext } from '../../hooks/usePracticeActivityTracker';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { primeLivePitchAudioContext, useLivePitch } from '../../state/useLivePitch';
import { blocksAppShortcut, isPlainSpace } from '../../utils/keyboardShortcuts';
import { useScreenShortcuts } from '../layout/shortcutHelpContext';
import { TrainerMetronome } from '../metronome/TrainerMetronome';
import { BpmInput } from '../tabs/BpmInput';
import { Button, Card } from '../ui/Primitives';
import styles from './RhythmicDisplacement.module.css';

interface DisplacementFieldsProps {
  value: DisplacementSettings;
  onChange: (next: DisplacementSettings) => void;
  current?: PhraseStep;
  results?: readonly (StepResult | undefined)[];
}

const STEP_SYMBOLS = ['–', '●', '>'] as const;
const RESULT_SYMBOLS = { tight: '✓', close: '✓', miss: '×', extra: '+' } as const;

/** Shared by the library, the workout editor and temporary practice variations. */
export function DisplacementFields({ value, onChange, current, results }: DisplacementFieldsProps) {
  const { t } = useI18n();
  const groups = phraseGroups(value.grouping);
  const length = stepsPerBar(value.meter);
  const labels = [t('displacement.rest'), t('displacement.hit'), t('metronome.accent')];
  const feedback = {
    tight: t('rhythm.tight'), close: t('rhythm.close'),
    miss: t('displacement.missed'), extra: t('displacement.extra'),
  };
  return (
    <div className={styles.fields}>
      <fieldset className={styles.controls} disabled={Boolean(current)}>
        <div className={styles.fieldGrid}>
          <label className={styles.field}>
            <span>{t('chords.transpose.mode')}</span>
            <select
              value={value.mode}
              onChange={(e) => onChange({ ...value, mode: e.target.value === 'echo' ? 'echo' : 'loop' })}
            >
              <option value="loop">{t('common.loop')}</option>
              <option value="echo">{t('displacement.echo')}</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>{t('metronome.meter')}</span>
            <select
              value={value.meter}
              onChange={(e) => onChange(resizePhrase(value, e.target.value as PhraseMeter, value.bars))}
            >
              {Object.keys(GROUPINGS).map((meter) => <option key={meter}>{meter}</option>)}
            </select>
          </label>
          <label className={styles.field}>
            <span>{t('ramp.bars')}</span>
            <select
              value={value.bars}
              onChange={(e) => onChange(resizePhrase(value, value.meter, e.target.value === '2' ? 2 : 1))}
            >
              <option value={1}>{t('callResp.oneBar')}</option>
              <option value={2}>{t('callResp.twoBars')}</option>
            </select>
          </label>
          {value.meter !== '4/4' && (
            <label className={styles.field}>
              <span>{t('metronome.accentPattern')}</span>
              <select value={value.grouping} onChange={(e) => onChange(regroupPhrase(value, e.target.value))}>
                {GROUPINGS[value.meter].map((group) => <option key={group}>{group}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className={styles.presets}>
          <Button size="sm" onClick={() => onChange({ ...DEFAULT_DISPLACEMENT, mode: value.mode })}>
            {t('displacement.displaced')}
          </Button>
          <Button size="sm" onClick={() => onChange({ ...SEVEN_EIGHT_RIFF, mode: value.mode })}>
            {t('displacement.riff')}
          </Button>
        </div>
      </fieldset>
      {Array.from({ length: value.bars }, (_, bar) => (
        <div key={bar} role="group" className={styles.bar} aria-label={t('callResp.barLabel', { n: bar + 1 })}>
          {groups.map(({ start, length: size }) => (
            <div key={start} className={styles.group} style={{ flexGrow: size }}>
              {Array.from({ length: size }, (_, i) => {
                const slot = bar * length + start + i;
                const step = value.steps[slot]!;
                const count = countLabel(value, slot);
                const result = results?.[slot];
                return (
                  <button
                    key={slot}
                    type="button"
                    disabled={Boolean(current)}
                    aria-current={current?.slot === slot ? 'step' : undefined}
                    aria-label={[count, labels[step], result && feedback[result]].filter(Boolean).join(' · ')}
                    className={styles.cell}
                    data-step={step}
                    data-result={result}
                    onClick={() => {
                      const steps = [...value.steps];
                      steps[slot] = step === 0 ? 1 : step === 1 ? 2 : 0;
                      onChange({ ...value, steps });
                    }}
                  >
                    <span>{count}</span>
                    <strong>{STEP_SYMBOLS[step]}</strong>
                    {result && <span className={styles.result}>{RESULT_SYMBOLS[result]}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ))}
      <div className={styles.legend}>
        <span>{t('displacement.hint')}</span>
        <Button
          size="sm" icon="arrow_forward" disabled={Boolean(current)}
          onClick={() => onChange({ ...value, steps: [...value.steps.slice(-1), ...value.steps.slice(0, -1)] })}
        >
          {t('displacement.shift')}
        </Button>
      </div>
    </div>
  );
}

interface RhythmicDisplacementProps {
  settings: DisplacementSettings;
  bpm?: number;
  workoutContext?: WorkoutContext;
}

export function RhythmicDisplacement({ settings, bpm = 90, workoutContext }: RhythmicDisplacementProps) {
  useScreenShortcuts('callResponse');
  const { t } = useI18n();
  const { data } = usePractice();
  const [phrase, setPhrase] = useState(settings);
  const [tempo, setTempo] = useState(bpm);
  const [click, setClick] = useState(true);
  const [backing, setBacking] = useState(true);
  const [metronome, setMetronome] = useState<MetronomeMaterial>();
  const [listening, setListening] = useState(false);
  const [current, setCurrent] = useState<DisplacementFrame>();
  const [audioError, setAudioError] = useState(false);
  const player = useRef<ReturnType<typeof startDisplacementPlayer> | null>(null);
  const tap = useRef<HTMLButtonElement>(null);
  const [score] = useState(() => new DisplacementScore());
  const [view, setView] = useState(() => score.snapshot(tempo));
  const playing = Boolean(current);
  const pitch = useLivePitch(listening, {
    subscribeOnly: true,
    onPickOnset: (atMs) => player.current?.onset(atMs, true),
  });

  // Close the pending attack window before the tracker flushes on navigation.
  useEffect(() => () => {
    player.current?.stop();
    player.current = null;
  }, []);
  const mode = t(phrase.mode === 'loop' ? 'common.loop' : 'displacement.echo');
  const subtitle = [phrase.meter, phrase.meter !== '4/4' && phrase.grouping, mode].filter(Boolean).join(' · ');
  usePracticeActivityTracker({
    isActive: playing,
    spec: {
      source: 'exercise',
      category: 'rhythm',
      exerciseType: 'rhythmic-displacement',
      itemId: `exercise:rhythmic-displacement:${phrase.meter}:${phrase.mode}`,
      route: '/exercises?tab=rhythmic-displacement',
      title: t('exercises.tab.displacement'),
      subtitle,
      ...workoutContext,
    },
    sessionKey: JSON.stringify([phrase, tempo, workoutContext?.workoutId]),
    getMetrics: () => {
      const { metrics, missed, extras } = score.snapshot(tempo);
      return {
        ...metrics,
        usedLoop: phrase.mode === 'loop',
        detail: `${subtitle} · ${t('displacement.missed')} ${missed} · ${t('displacement.extra')} ${extras}`,
      };
    },
    onSessionReset: () => {
      score.reset();
      setView(score.snapshot(tempo));
    },
  });

  useEffect(() => {
    if (!playing) return;
    tap.current?.focus({ preventScroll: true });
    const onTap = (e: KeyboardEvent) => {
      if (!isPlainSpace(e) || blocksAppShortcut(e)) return;
      if (e.target instanceof HTMLButtonElement && e.target !== tap.current) return;
      e.preventDefault();
      if (!e.repeat) player.current?.onset(performance.now(), false);
    };
    window.addEventListener('keydown', onTap);
    return () => window.removeEventListener('keydown', onTap);
  }, [playing]);

  const toggle = () => {
    if (player.current) {
      player.current.stop();
      player.current = null;
      setCurrent(undefined);
      setView(score.snapshot(tempo));
      return;
    }
    setAudioError(false);
    try {
      player.current = startDisplacementPlayer(phrase, tempo, data.metronomeSound, click, score, (step) => {
        setCurrent(step);
        setView(score.snapshot(tempo));
      }, metronome, metronome ? backing : true);
    } catch {
      setAudioError(true);
    }
  };
  const phase = current?.phase === 'count' ? t('songs.countIn')
    : current?.phase === 'listen' ? t('displacement.listen') : t('common.play');
  const { metrics } = view;
  return (
    <Card className={styles.panel}>
      <div className={styles.transport}>
        <Button variant="primary" icon={playing ? 'stop' : 'play_arrow'} onClick={toggle}>
          {t(playing ? 'common.stop' : 'common.start')}
        </Button>
        <fieldset className={styles.tempo} disabled={playing}>
          <span aria-hidden="true">♩ =</span>
          <BpmInput ariaLabel={`${t('common.tempo')} (BPM)`} value={tempo} onChange={setTempo} min={30} max={300} />
          <span>BPM</span>
        </fieldset>
        <Button
          aria-pressed={click}
          icon="timer"
          onClick={() => { player.current?.setClick(!click); setClick(!click); }}
        >
          {t('metronome.click')}
        </Button>
        {metronome && <Button aria-pressed={backing}
          onClick={() => { player.current?.setBacking(!backing); setBacking(!backing); }}>
          {t('study.backing')}
        </Button>}
        <Button
          icon={listening ? 'mic_off' : 'mic'}
          aria-pressed={listening}
          onClick={() => {
            if (!listening) primeLivePitchAudioContext();
            setListening(!listening);
          }}
        >
          {t(listening ? 'heatmap.stopListening' : 'bend.startListening')}
        </Button>
        <Button
          ref={tap}
          disabled={!playing}
          icon="touch_app"
          className={styles.tap}
          onPointerDown={(e) => {
            if (e.button === 0) player.current?.onset(performance.now(), false);
          }}
          onClick={(e) => {
            if (e.detail === 0) player.current?.onset(performance.now(), false);
          }}
        >
          {t('callResp.tapHit')}
        </Button>
        <strong role="status">{playing && phase}</strong>
      </div>
      {audioError && <p role="alert">{t('displacement.audioError')}</p>}
      {pitch.error && (
        <p role="alert">{pitch.error} <Button onClick={pitch.retry}>{t('common.retry')}</Button></p>
      )}
      <TrainerMetronome
        pattern={metronome}
        onChange={(next) => {
          setMetronome(next);
          if (!click) {
            player.current?.setClick(true);
            setClick(true);
          }
        }}
        onClear={() => {
          setMetronome(undefined);
          setBacking(true);
          player.current?.setBacking(true);
        }}
        disabled={playing}
        beats={displacementMeter(phrase)}
        bar={current?.bar}
        tick={click ? current?.metronomeTick : undefined}
      />
      <DisplacementFields value={phrase} onChange={setPhrase} current={current} results={view.results} />
      <dl className={styles.stats}>
        <div><dt>{t('stats.metric.accuracy')}</dt><dd>{metrics.accuracyPct === undefined ? '—' : `${metrics.accuracyPct}%`}</dd></div>
        <div><dt>{t('displacement.hit')}</dt><dd>{metrics.hits ?? 0}</dd></div>
        <div><dt>{t('displacement.missed')}</dt><dd>{view.missed}</dd></div>
        <div><dt>{t('displacement.extra')}</dt><dd>{view.extras}</dd></div>
        <div><dt>{t('stats.avgTiming')}</dt><dd>{metrics.avgTimingOffsetMs === undefined ? '—' : `${metrics.avgTimingOffsetMs} ms`}</dd></div>
      </dl>
    </Card>
  );
}
