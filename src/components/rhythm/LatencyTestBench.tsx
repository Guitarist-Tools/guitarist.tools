import { memo, useId, useState } from 'react';
import { RHYTHM_BUFFER_OPTIONS } from '../../audio/nativeBufferDefaults';
import type { HalLatencyReport, LoopbackTestResult } from '../../audio/nativeRhythmBridge';
import { useRadioGroupKeyboard } from '../../hooks/useRadioGroupKeyboard';
import { useI18n } from '../../i18n/useI18n';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './LatencyTestBench.module.css';

interface LatencyTestBenchProps {
  hal: HalLatencyReport | null;
  bufferFrames: number;
  fineTrimMs: number;
  isEngineRunning: boolean;
  isClickVerifying: boolean;
  clickSamplesMs: number[];
  onChangeBufferFrames: (frames: number) => void;
  onChangeFineTrimMs: (ms: number) => void;
  onRunLoopback: () => Promise<LoopbackTestResult>;
  onToggleClickVerify: () => void;
}

const BUFFER_OPTIONS = RHYTHM_BUFFER_OPTIONS;
const TRIM_SLIDER_MIN_MS = -80;
const TRIM_SLIDER_MAX_MS = 80;
const TRIM_NUDGE_STEPS = [-5, -1, 1, 5] as const;

function clampFineTrim(ms: number): number {
  const clamped = Math.max(-100, Math.min(100, ms));
  return Math.round(clamped * 10) / 10;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
  return Math.round(med * 10) / 10;
}

/** Deterministic CoreAudio HAL latency inspector, 5-ping impulse loopback test, and click-lock bench. */
export const LatencyTestBench = memo(function LatencyTestBench({
  hal,
  bufferFrames,
  fineTrimMs,
  isEngineRunning,
  isClickVerifying,
  clickSamplesMs,
  onChangeBufferFrames,
  onChangeFineTrimMs,
  onRunLoopback,
  onToggleClickVerify,
}: LatencyTestBenchProps) {
  const { t } = useI18n();
  const fineTrimSliderId = useId();
  const [expanded, setExpanded] = useState(false);
  const [testingLoopback, setTestingLoopback] = useState(false);
  const [loopbackResult, setLoopbackResult] = useState<LoopbackTestResult | null>(null);
  const [loopbackError, setLoopbackError] = useState<string | null>(null);

  const { getTabIndex: getRadioTabIndex, onKeyDown: onRadioGroupKeyDown } = useRadioGroupKeyboard();
  const hasCheckedBuffer = BUFFER_OPTIONS.some((size) => size === bufferFrames);
  const isOpen = expanded || isClickVerifying || testingLoopback;

  const handleRunLoopback = async () => {
    setTestingLoopback(true);
    setLoopbackError(null);
    try {
      const res = await onRunLoopback();
      setLoopbackResult(res);
    } catch (err) {
      setLoopbackError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingLoopback(false);
    }
  };

  const clickMedian = medianOf(clickSamplesMs);
  const trimText = `${fineTrimMs > 0 ? '+' : ''}${fineTrimMs.toFixed(1)} ms`;
  const sliderVal = Math.max(TRIM_SLIDER_MIN_MS, Math.min(TRIM_SLIDER_MAX_MS, fineTrimMs));
  const trimStatusText =
    Math.abs(fineTrimMs) < 0.1
      ? t('rhythm.trimAutoHal')
      : fineTrimMs > 0
        ? t('rhythm.trimCompensating', { ms: `+${fineTrimMs.toFixed(1)}` })
        : t('rhythm.trimNegativeWarn', { ms: fineTrimMs.toFixed(1) });

  return (
    <Card className={`${styles.bench} ${isOpen ? styles.benchOpen : styles.benchCollapsed}`}>
      <button
        type="button"
        className={styles.disclosureTrigger}
        aria-expanded={isOpen}
        onClick={() => {
          if (isClickVerifying || testingLoopback) return;
          setExpanded((prev) => !prev);
        }}
      >
        <span className={styles.disclosureLead}>
          <span className="material-symbols-outlined" aria-hidden="true">tune</span>
          <span className={styles.disclosureTitle}>{t('rhythm.timingSetup')}</span>
        </span>
        <span className={styles.disclosureMeta}>
          <Badge tone="success">
            {t('rhythm.synced')}{hal && ` · ${hal.roundTripHardwareMs.toFixed(1)} ms RTT`}
          </Badge>
          {Math.abs(fineTrimMs) >= 0.1 && (
            <Badge tone="accent">{t('rig.live.trim')} {trimText}</Badge>
          )}
          <span
            className={`material-symbols-outlined ${styles.disclosureChevron} ${isOpen ? styles.disclosureChevronOpen : ''}`}
            aria-hidden="true"
          >
            expand_more
          </span>
        </span>
      </button>

      {isOpen && (
        <div className={styles.benchBody}>
      <div className={styles.header}>
        <div>
          <div className={styles.badges}>
            <Badge tone="success">
              {t('rhythm.hardwareClock', { driver: hal?.driverBackend ?? t('rhythm.native') })}
            </Badge>
            {hal && (
              <Badge tone="neutral">
                {(hal.sampleRate / 1000).toFixed(1)} kHz · {hal.bufferFrames} smp ({hal.bufferMs.toFixed(2)} ms)
              </Badge>
            )}
            <Badge tone={Math.abs(fineTrimMs) < 0.5 ? 'success' : 'accent'}>
              {t('rig.live.trim')} {trimText}
            </Badge>
          </div>
          <h3 className={styles.title}>{t('rhythm.testLatency')}</h3>
          <p className={styles.sub}>{t('rhythm.latencySetup')}</p>
        </div>

        <div
          className={styles.bufferPicker}
          role="radiogroup"
          aria-label={t('rhythm.bufferSize')}
          onKeyDown={onRadioGroupKeyDown}
        >
          {BUFFER_OPTIONS.map((size, idx) => {
            const ms = ((size / (hal?.sampleRate ?? 48000)) * 1000).toFixed(2);
            const isChecked = bufferFrames === size;
            return (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={isChecked}
                tabIndex={getRadioTabIndex(isChecked, idx, hasCheckedBuffer)}
                className={`${styles.bufBtn} ${isChecked ? styles.bufActive : ''}`}
                onClick={() => onChangeBufferFrames(size)}
              >
                <span className="mono-tabular">{size} smp</span>
                <span className={styles.bufSub}>{ms} ms</span>
              </button>
            );
          })}
        </div>
      </div>

      {hal && (
        <div className={styles.halGrid}>
          <div className={styles.halStat}>
            <span className={styles.halLabel}>{t('rig.live.input')} HAL ({hal.inputDeviceName})</span>
            <span className={`${styles.halVal} mono-tabular`}>{hal.inputTotalMs.toFixed(2)} ms</span>
            <span className={`${styles.halDetail} mono-tabular`}>
              buf {hal.bufferFrames} + dev {hal.inputDeviceLatencyFrames} + str {hal.inputStreamLatencyFrames} + safe{' '}
              {hal.inputSafetyOffsetFrames} smp
            </span>
          </div>

          <div className={styles.halStat}>
            <span className={styles.halLabel}>{t('rig.live.output')} HAL ({hal.outputDeviceName})</span>
            <span className={`${styles.halVal} mono-tabular`}>{hal.outputTotalMs.toFixed(2)} ms</span>
            <span className={`${styles.halDetail} mono-tabular`}>
              buf {hal.bufferFrames} + dev {hal.outputDeviceLatencyFrames} + str {hal.outputStreamLatencyFrames} + safe{' '}
              {hal.outputSafetyOffsetFrames} smp
            </span>
          </div>

          <div className={styles.halStat}>
            <span className={styles.halLabel}>RTT</span>
            <span className={`${styles.halVal} ${styles.halAccent} mono-tabular`}>
              {hal.roundTripHardwareMs.toFixed(2)} ms
            </span>
            <span className={styles.halDetail}>{t('rhythm.autoCompensation')}</span>
          </div>
        </div>
      )}

      <div className={styles.manualTrimBox}>
        <div className={styles.manualTrimHead}>
          <div>
            <label htmlFor={fineTrimSliderId} className={styles.testTitle}>
              {t('rhythm.wirelessTrimTitle')}
            </label>
            <p className={styles.testDesc}>{trimStatusText}</p>
          </div>
          <span className={`${styles.trimReadout} mono-tabular`} aria-hidden="true">
            {trimText}
          </span>
        </div>

        <input
          id={fineTrimSliderId}
          type="range"
          min={TRIM_SLIDER_MIN_MS}
          max={TRIM_SLIDER_MAX_MS}
          step={0.5}
          value={sliderVal}
          aria-valuetext={trimStatusText}
          className={styles.trimSlider}
          onChange={(e) => onChangeFineTrimMs(clampFineTrim(Number(e.target.value)))}
        />

        <div className={styles.trimScaleLegend} aria-hidden="true">
          <span>← {t('rhythm.trimPoleLess')}</span>
          <span>0 ms</span>
          <span>{t('rhythm.trimPoleMore')} →</span>
        </div>

        <div className={styles.trimNudgeGrid}>
          {TRIM_NUDGE_STEPS.map((delta) => (
            <Button
              key={delta}
              variant="secondary"
              size="sm"
              className="mono-tabular"
              onClick={() => onChangeFineTrimMs(clampFineTrim(fineTrimMs + delta))}
            >
              {delta > 0 ? `+${delta} ms` : `${delta} ms`}
            </Button>
          ))}
          {fineTrimMs !== 0 && (
            <Button variant="ghost" size="sm" onClick={() => onChangeFineTrimMs(0)}>
              {t('common.reset')} (0 ms)
            </Button>
          )}
        </div>
      </div>

      <div className={styles.testsGrid}>
        <div className={styles.testBox}>
          <div className={styles.testHead}>
            <div>
              <h4 className={styles.testTitle}>1. {t('rhythm.loopback')}</h4>
              <p className={styles.testDesc}>{t('rhythm.loopbackHelp')}</p>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon="radar"
              disabled={!isEngineRunning || testingLoopback}
              onClick={() => void handleRunLoopback()}
            >
              {t(testingLoopback ? 'rhythm.pinging' : 'rhythm.runPings')}
            </Button>
          </div>

          {loopbackError && (
            <div role="alert" className={styles.errText}>
              {loopbackError}
            </div>
          )}

          {loopbackResult && (
            <div className={`${styles.resultBox} ${loopbackResult.success ? styles.resOk : styles.resWarn}`}>
              <p className={styles.resMsg}>{loopbackResult.message}</p>
              {loopbackResult.success && (
                <>
                  <div className={`${styles.pingRow} mono-tabular`}>
                    {loopbackResult.pingsMs.map((p, idx) => (
                      <span key={idx} className={styles.pingChip}>
                        #{idx + 1}: {p > 0 ? '+' : ''}
                        {p.toFixed(2)} ms
                      </span>
                    ))}
                  </div>
                  <div className={styles.resActions}>
                    <span className="mono-tabular">
                      {t('rhythm.measuredRtt')} <strong>{loopbackResult.medianRttMs.toFixed(2)} ms</strong> · {t('rhythm.jitter')}{' '}
                      <strong>±{loopbackResult.jitterMs.toFixed(2)} ms</strong>
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      icon="check"
                      onClick={() => onChangeFineTrimMs(loopbackResult.residualTrimMs)}
                    >
                      {t('rhythm.applyTrim')} {loopbackResult.residualTrimMs > 0 ? '+' : ''}
                      {loopbackResult.residualTrimMs.toFixed(2)} ms → 0.0 ms
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className={styles.testBox}>
          <div className={styles.testHead}>
            <div>
              <h4 className={styles.testTitle}>2. {t('rhythm.beatTest')}</h4>
              <p className={styles.testDesc}>{t('rhythm.beatHelp')}</p>
            </div>
            <div className={styles.btnPair}>
              <Button
                variant={isClickVerifying ? 'primary' : 'secondary'}
                size="sm"
                icon="verified"
                className="mono-tabular"
                style={{ minInlineSize: '9.5rem' }}
                disabled={!isEngineRunning}
                onClick={onToggleClickVerify}
              >
                {isClickVerifying ? `${t('ui.listen')} (${clickSamplesMs.length}/8)` : t('rhythm.verifyBeats')}
              </Button>
              {fineTrimMs !== 0 && (
                <Button variant="ghost" size="sm" onClick={() => onChangeFineTrimMs(0)}>
                  {t('common.reset')} (0 ms)
                </Button>
              )}
            </div>
          </div>

          {clickSamplesMs.length > 0 && (
            <div className={`${styles.resultBox} ${styles.resOk}`}>
              <div className={`${styles.pingRow} mono-tabular`}>
                {clickSamplesMs.map((ms, i) => (
                  <span key={i} className={styles.pingChip}>
                    #{i + 1}: {ms > 0 ? '+' : ''}
                    {ms.toFixed(1)} ms
                  </span>
                ))}
              </div>
              <div className={styles.resActions}>
                <span className="mono-tabular">
                  {t('rhythm.residual')} <strong>{clickMedian > 0 ? '+' : ''}{clickMedian.toFixed(1)} ms</strong>
                </span>
                {clickSamplesMs.length >= 4 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onChangeFineTrimMs(Math.round((fineTrimMs + clickMedian) * 10) / 10)}
                  >
                    {t('rhythm.applyTrim')} {clickMedian > 0 ? '+' : ''}
                    {clickMedian.toFixed(1)} ms
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
        </div>
      )}
    </Card>
  );
});
