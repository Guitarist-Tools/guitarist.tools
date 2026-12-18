import { memo, useCallback, useId, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { MetronomeSound, Subdivision } from '../../domain/types';
import { DEFAULT_TRACK_STUDIO_PREFS, type FixedMetronome } from '../../domain/trackStudioPrefs';
import {
  beatClick,
  findBeatStateAtTime,
  type ActiveBeatState,
  type EffectiveBeat,
} from '../../tracks/beatMapMath';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import type {
  BeatMap,
  BeatMapOverridesPatch,
  SmartMetronomeSettings,
  TempoMultiplier,
} from '../../tracks/types';
import { Badge, Button, Card, ModalDialog, SegmentedControl } from '../ui/Primitives';
import { suggestFixedTempo } from '../../tracks/suggestFixedTempo';
import { FixedMetronomeControls } from './FixedMetronomeControls';
import { LevelResetButton, PercentLevelInput } from './PercentLevelInput';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import pageStyles from '../../pages/TrackExtractionPage.module.css';
import styles from './SmartMetronomeBar.module.css';

interface SmartMetronomeBarProps {
  readonly duration: number;
  readonly fixed?: FixedMetronome;
  readonly onFixedChange: (next: FixedMetronome) => void;
  readonly beatMap: BeatMap | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly isPlaying: boolean;
  readonly isLoadingBeatMap: boolean;
  readonly isAnalyzing: boolean;
  readonly analysisError: string | null;
  readonly settings: SmartMetronomeSettings;
  readonly onSettingsChange: (patch: Partial<SmartMetronomeSettings>) => void;
  readonly onAnalyze: (force?: boolean) => Promise<void>;
  readonly onUpdateOverrides: (patch: BeatMapOverridesPatch) => void;
  readonly onResetOverrides: () => void;
  readonly onEditGrid?: () => void;
  readonly editGridDisabled?: boolean;
}

type SubdivisionKey = '1' | '2' | '3' | '4';
type FeelKey = '0.5' | '1' | '2';

const FEEL_OPTIONS: readonly { readonly value: FeelKey; readonly label: string }[] = [
  { value: '0.5', label: '½×' },
  { value: '1', label: '1×' },
  { value: '2', label: '2×' },
];

const DEFAULT_METRONOME_SOUND: MetronomeSound = 'woodblock';
const DEFAULT_METRONOME_VOLUME_PCT = Math.round(
  DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeVolume * 100,
);

const SOUND_OPTIONS: readonly { readonly value: MetronomeSound; readonly labelKey: TranslationKey }[] = [
  { value: 'woodblock', labelKey: 'songs.soundWoodblock' },
  { value: 'synth', labelKey: 'songs.soundSynth' },
  { value: 'cowbell', labelKey: 'songs.soundCowbell' },
];

function AnalysisErrorBanner({ message }: { readonly message: string }) {
  return (
    <div role="alert" className={pageStyles.errorBox}>
      <span className="material-symbols-outlined" aria-hidden="true">
        error
      </span>
      <span>{message}</span>
    </div>
  );
}

function BeatPulseDots({
  meter,
  activeBeatInBar,
  isPlaying,
  accented,
}: {
  readonly meter: number;
  readonly activeBeatInBar: number;
  readonly isPlaying: boolean;
  readonly accented: boolean;
}) {
  return (
    <span className={styles.beatDots} aria-hidden="true">
      {Array.from({ length: Math.min(meter, 32) }, (_, idx) => {
        const beatNum = idx + 1;
        const isActive = isPlaying && beatNum === activeBeatInBar;
        const dotClass = isActive
          ? accented
            ? `${styles.beatDot} ${styles.beatDotDownbeat}`
            : `${styles.beatDot} ${styles.beatDotActive}`
          : styles.beatDot;
        return <span key={beatNum} className={dotClass} />;
      })}
    </span>
  );
}

export function MetronomeVolume({ volume, onChange, compact }: {
  readonly volume: number;
  readonly onChange: (volume: number) => void;
  readonly compact?: boolean;
}) {
  const { t } = useI18n();
  const volumeId = useId();
  const volumePercent = Math.round(volume * 100);
  const volumeVars = {
    '--attr-min': 0,
    '--attr-max': 200,
    '--control-value': volumePercent,
  } as CSSProperties;

  return (
    <div className={styles.volumeWrap}>
      <label htmlFor={volumeId} className={compact ? 'sr-only' : styles.fieldLabel}>
        {t(compact ? 'songs.clickVolume' : 'songs.volShort')}
      </label>
      <input
        id={volumeId}
        type="range"
        className={pageStyles.studioSlider}
        style={volumeVars}
        min={0}
        max={200}
        step={1}
        value={volumePercent}
        aria-valuetext={t('songs.metronomeVolAria', { pct: volumePercent })}
        onChange={event => onChange(Number(event.target.value) / 100)}
      />
      <PercentLevelInput
        value={volumePercent}
        min={0}
        max={200}
        defaultValue={DEFAULT_METRONOME_VOLUME_PCT}
        ariaLabel={t('songs.metronomeVolPctAria')}
        onCommit={pct => onChange(pct / 100)}
        onReset={() => onChange(DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeVolume)}
        resetAriaLabel={t('songs.resetMetronomeVolAria')}
      />
    </div>
  );
}

const BeatAudioControls = memo(function BeatAudioControls({
  settings,
  onSettingsChange,
  beatUnit,
  customAccents,
  groupOnly,
}: {
  readonly beatUnit: number;
  readonly customAccents: boolean;
  readonly groupOnly: boolean;
  readonly settings: SmartMetronomeSettings;
  readonly onSettingsChange: (patch: Partial<SmartMetronomeSettings>) => void;
}) {
  const { t } = useI18n();
  const soundId = useId();

  return (
    <div className={styles.rightGroup}>
      <MetronomeVolume volume={settings.volume} onChange={volume => onSettingsChange({ volume })} />
      <div className={styles.controlField}>
        <label htmlFor={soundId} className={styles.fieldLabel}>
          {t('songs.clickShort')}
        </label>
        <select
          id={soundId}
          className={`${styles.compactSelect} ${
            settings.soundType !== DEFAULT_METRONOME_SOUND ? styles.compactSelectModified : ''
          }`}
          value={settings.soundType}
          onChange={(event) =>
            onSettingsChange({ soundType: event.target.value as MetronomeSound })
          }
        >
          {SOUND_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {t(opt.labelKey)}
            </option>
          ))}
        </select>
        <LevelResetButton
          disabled={settings.soundType === DEFAULT_METRONOME_SOUND}
          ariaLabel={t('songs.resetMetronomeSoundAria')}
          title={t('songs.resetMetronomeSoundAria')}
          onReset={() => onSettingsChange({ soundType: DEFAULT_METRONOME_SOUND })}
        />
      </div>

      {!groupOnly && (
        <SegmentedControl<SubdivisionKey>
          ariaLabel={t('songs.metronomeSubdivAria')}
          value={String(settings.subdivision) as SubdivisionKey}
          onChange={(key) => onSettingsChange({ subdivision: Number(key) as Subdivision })}
          options={[
            { value: '1', label: `1/${beatUnit}` },
            { value: '2', label: `1/${beatUnit * 2}` },
            { value: '3', label: t('songs.subdivTrip') },
            { value: '4', label: `1/${beatUnit * 4}` },
          ]}
        />
      )}

      {customAccents || groupOnly ? (
        <Badge>{t(groupOnly ? 'songs.groupStarts' : 'songs.gridAccents')}</Badge>
      ) : (
        <button
          type="button"
          className={`${styles.accentToggleBtn} ${
            settings.accentDownbeat ? styles.accentToggleBtnOn : ''
          }`}
          aria-pressed={settings.accentDownbeat}
          onClick={() => onSettingsChange({ accentDownbeat: !settings.accentDownbeat })}
        >
          {t('songs.accent1')}
        </button>
      )}
    </div>
  );
});

const BeatGridAdjustmentPanel = memo(function BeatGridAdjustmentPanel({
  beatMap,
  meter,
  onUpdateOverrides,
  onResetOverrides,
  onRedetect,
}: {
  readonly beatMap: BeatMap;
  readonly meter: number;
  readonly onUpdateOverrides: (patch: BeatMapOverridesPatch) => void;
  readonly onResetOverrides: () => void;
  readonly onRedetect: () => void;
}) {
  const { t } = useI18n();
  const offsetId = useId();
  const offsetMs = Math.round(beatMap.overrides.offset_ms);
  const hasCustomOverrides =
    beatMap.overrides.tempo_multiplier !== 1 ||
    beatMap.overrides.downbeat_shift !== 0 ||
    beatMap.overrides.offset_ms !== 0;

  const offsetVars = {
    '--attr-min': -100,
    '--attr-max': 100,
    '--control-value': offsetMs,
  } as CSSProperties;

  const handleShiftDownbeat = () => {
    const nextShift = (beatMap.overrides.downbeat_shift + 1) % Math.max(1, meter);
    onUpdateOverrides({ downbeat_shift: nextShift });
  };

  return (
    <details className={styles.gridDetails}>
      <summary className={styles.gridSummary}>
        <span>{t(hasCustomOverrides ? 'songs.adjustBeatGridModified' : 'songs.adjustBeatGrid')}</span>
      </summary>

      <div className={styles.gridPanel}>
        <div className={styles.gridControls}>
          <div className={styles.controlField}>
            <span className={styles.fieldLabel}>{t('songs.feelLabel')}</span>
            <SegmentedControl<FeelKey>
              ariaLabel={t('songs.feelAria')}
              value={String(beatMap.overrides.tempo_multiplier) as FeelKey}
              onChange={(key) =>
                onUpdateOverrides({ tempo_multiplier: Number(key) as TempoMultiplier })
              }
              options={FEEL_OPTIONS}
            />
          </div>

          <Button variant="secondary" size="sm" icon="sync_alt" onClick={handleShiftDownbeat}>
            {beatMap.overrides.downbeat_shift > 0
              ? t('songs.shiftBeatWithCount', { count: beatMap.overrides.downbeat_shift })
              : t('songs.shiftBeat1')}
          </Button>

          <div className={styles.offsetWrap}>
            <label htmlFor={offsetId} className={styles.fieldLabel}>
              {t('songs.offsetLabel')}
            </label>
            <input
              id={offsetId}
              type="range"
              className={pageStyles.studioSlider}
              style={offsetVars}
              min={-100}
              max={100}
              step={1}
              value={offsetMs}
              aria-valuetext={t('songs.offsetAriaMs', { ms: offsetMs })}
              onChange={(event) => onUpdateOverrides({ offset_ms: Number(event.target.value) })}
            />
            <span className={`${styles.volumePct} mono-tabular`}>
              {t('recorder.msValue', { ms: offsetMs > 0 ? `+${offsetMs}` : offsetMs })}
            </span>
          </div>

          {hasCustomOverrides && (
            <Button variant="secondary" size="sm" onClick={onResetOverrides}>
              {t('common.reset')}
            </Button>
          )}

          <Button variant="secondary" size="sm" icon="refresh" onClick={onRedetect}>
            {t('songs.redetectBeats')}
          </Button>
        </div>

        <span className={styles.gridHint}>
          {beatMap.engine === 'beat_this'
            ? t('songs.beatThisHint', { model: beatMap.model })
            : t('songs.dspFallbackHint')}{' '}
          &middot; {t('songs.shiftClickHint')}
        </span>
      </div>
    </details>
  );
});

function MetronomeReadout({
  beatMap,
  activeBeat,
  isPlaying,
  accentDownbeat,
}: {
  readonly beatMap: BeatMap | null;
  readonly activeBeat: ActiveBeatState | null;
  readonly isPlaying: boolean;
  readonly accentDownbeat: boolean;
}) {
  const { t } = useI18n();
  const displayedBpm = activeBeat?.fixed ? activeBeat.localBpm : Math.round(
    activeBeat?.localBpm ?? (beatMap ? beatMap.median_bpm * beatMap.overrides.tempo_multiplier : 0),
  );
  const meter = activeBeat?.beatsPerBar ?? beatMap?.dominant_beats_per_bar ?? 4;
  const displayedBar = (activeBeat?.barIndex ?? 0) + 1;

  return (
    <div className={styles.readoutGroup}>
      <span className={`${styles.bpmValue} mono-tabular`}>{t('songs.bpmValue', { bpm: displayedBpm })}</span>
      <span className={`${styles.barReadout} mono-tabular`}>
        {activeBeat?.unmeasured ? t('songs.gridUnassigned') : t('songs.barMeter', {
          bar: displayedBar,
          meter,
          unit: activeBeat?.beatUnit ?? beatMap?.dominant_beat_unit ?? 4,
        })}
      </span>
      {!activeBeat?.fixed && beatMap?.is_variable_tempo && (
        <Badge tone="accent">
          {t('songs.dynamicBpm', {
            min: Math.round(beatMap.min_bpm),
            max: Math.round(beatMap.max_bpm),
          })}
        </Badge>
      )}
      {!activeBeat?.unmeasured && <BeatPulseDots
        meter={meter}
        activeBeatInBar={activeBeat?.beatInBar ?? 1}
        isPlaying={isPlaying}
        accented={activeBeat ? beatClick(activeBeat, accentDownbeat) === 'accent' : accentDownbeat}
      />}
    </div>
  );
}

/** Studio bar for AI beat detection, live tempo/bar readout, and Smart Metronome controls. */
export const SmartMetronomeBar = memo(function SmartMetronomeBar({
  duration,
  fixed,
  onFixedChange,
  beatMap,
  effectiveBeats,
  getCurrentTime,
  subscribeTime,
  isPlaying,
  isLoadingBeatMap,
  isAnalyzing,
  analysisError,
  settings,
  onSettingsChange,
  onAnalyze,
  onUpdateOverrides,
  onResetOverrides,
  onEditGrid,
  editGridDisabled,
}: SmartMetronomeBarProps) {
  const { t } = useI18n();
  const progressId = useId();
  const markers = beatMap?.original_beats?.length ? beatMap.original_beats : beatMap?.beats;
  const suggestion = useMemo(() => {
    const estimate = markers && suggestFixedTempo(markers);
    return estimate && estimate.firstDownbeat < duration ? estimate : null;
  }, [markers, duration]);
  const [confirmRedetect, setConfirmRedetect] = useState(false);
  const showRedetect = useCallback(() => setConfirmRedetect(true), []);
  const readBeat = () => findBeatStateAtTime(effectiveBeats, getCurrentTime());
  const currentBeat = useSyncExternalStore(subscribeTime, readBeat, readBeat);
  // Show the meter during the intro but don't light beat one until the click sounds.
  const activeBeat = currentBeat ?? effectiveBeats[0] ?? null;

  if (isAnalyzing) {
    return (
      <Card className={styles.bar}>
        <div className={styles.analyzingWrap}>
          <label htmlFor={progressId} className={styles.analyzingLabel}>
            {t('songs.detectingBeatsProgress')}
          </label>
          <progress id={progressId} className={pageStyles.nativeProgress} />
        </div>
      </Card>
    );
  }

  const modeSelector = duration > 0 && (
    <SegmentedControl<'grid' | 'fixed'>
      ariaLabel={t('songs.clickMode')}
      value={fixed?.enabled ? 'fixed' : 'grid'}
      disabled={isLoadingBeatMap && !fixed}
      options={[
        { value: 'grid', label: t(beatMap?.grid ? 'songs.editedMode' : 'songs.gridDetected') },
        { value: 'fixed', label: t('songs.fixedMode') },
      ]}
      onChange={mode => {
        const enabled = mode === 'fixed';
        if (enabled === !!fixed?.enabled) return;
        onFixedChange(fixed ? { ...fixed, enabled } : {
          enabled, bpm: suggestion?.bpm ?? 120, firstDownbeat: suggestion?.firstDownbeat ?? 0,
          beatsPerBar: 4, beatUnit: 4,
        });
      }}
    />
  );

  if (!fixed?.enabled && (!beatMap || beatMap.beats.length === 0)) {
    return (
      <Card className={styles.bar}>
        <div className={styles.detectPrompt}>
          <div className={styles.detectCopy}>
            <span className={styles.detectTitle}>{t('songs.smartMetronomeHeading')}</span>
            <span className={styles.detectSub}>
              {t(isLoadingBeatMap ? 'songs.checkingBeatMap' : 'songs.detectBeatsDesc')}
            </span>
          </div>
          {modeSelector}
          <Button
            variant="primary"
            size="sm"
            icon="auto_awesome"
            disabled={isLoadingBeatMap}
            onClick={() => void onAnalyze(false)}
          >
            {t('songs.detectBeatsBtn')}
          </Button>
        </div>
        {analysisError && <AnalysisErrorBanner message={analysisError} />}
      </Card>
    );
  }

  return (
    <Card className={styles.bar}>
      <div className={styles.primaryRow}>
        <div className={styles.leftGroup}>
          <button
            type="button"
            className={`${styles.powerBtn} ${settings.enabled ? styles.powerBtnActive : ''}`}
            aria-pressed={settings.enabled}
            onClick={() => onSettingsChange({ enabled: !settings.enabled })}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {settings.enabled ? 'volume_up' : 'music_note'}
            </span>
            <span>{t('songs.smartMetronomeBtn')}</span>
          </button>

          {modeSelector}
          <MetronomeReadout
            beatMap={beatMap}
            activeBeat={activeBeat}
            isPlaying={isPlaying && !!currentBeat}
            accentDownbeat={settings.accentDownbeat}
          />
          {onEditGrid && !fixed?.enabled && (
            <Button
              variant="secondary"
              size="sm"
              icon="edit"
              onClick={onEditGrid}
              disabled={isLoadingBeatMap || editGridDisabled}
            >
              {t('songs.editBeatGrid')}
            </Button>
          )}
        </div>

        <BeatAudioControls
          settings={settings}
          onSettingsChange={onSettingsChange}
          beatUnit={activeBeat?.beatUnit ?? beatMap?.dominant_beat_unit ?? 4}
          customAccents={activeBeat?.accent != null}
          groupOnly={Boolean(activeBeat?.groupOnly)}
        />
      </div>

      {fixed?.enabled ? (
        <FixedMetronomeControls fixed={fixed} suggestion={suggestion} duration={duration}
          getCurrentTime={getCurrentTime} onChange={onFixedChange} />
      ) : beatMap?.grid ? (
        <div className={styles.gridControls}>
          <Button variant="secondary" size="sm" icon="refresh" onClick={showRedetect}>
            {t('songs.redetectBeats')}
          </Button>
          <span className={styles.gridHint}>{t('songs.redetectEditedHint')}</span>
        </div>
      ) : beatMap && (
        <BeatGridAdjustmentPanel
          beatMap={beatMap}
          meter={beatMap.dominant_beats_per_bar}
          onUpdateOverrides={onUpdateOverrides}
          onResetOverrides={onResetOverrides}
          onRedetect={showRedetect}
        />
      )}

      {confirmRedetect && (
        <ModalDialog
          open
          title={t('songs.redetectBeats')}
          onClose={() => setConfirmRedetect(false)}
          footer={
            <>
              <Button variant="secondary" autoFocus onClick={() => setConfirmRedetect(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmRedetect(false);
                  void onAnalyze(true);
                }}
              >
                {t('songs.redetectBeats')}
              </Button>
            </>
          }
        >
          <p className={pageStyles.dialogDescription}>{t('songs.redetectWarning')}</p>
        </ModalDialog>
      )}

      {analysisError && <AnalysisErrorBanner message={analysisError} />}
    </Card>
  );
});
