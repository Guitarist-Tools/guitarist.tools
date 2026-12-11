import { useState } from 'react';
import { RHYTHM_BUFFER_OPTIONS } from '../../audio/nativeBufferDefaults';
import type { HalLatencyReport, LoopbackTestResult } from '../../audio/nativeRhythmBridge';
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

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
  return Math.round(med * 10) / 10;
}

/** Deterministic CoreAudio HAL latency inspector, 5-ping impulse loopback test, and click-lock bench. */
export function LatencyTestBench({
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
  const [expanded, setExpanded] = useState(false);
  const [testingLoopback, setTestingLoopback] = useState(false);
  const [loopbackResult, setLoopbackResult] = useState<LoopbackTestResult | null>(null);
  const [loopbackError, setLoopbackError] = useState<string | null>(null);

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
          <span className={styles.disclosureTitle}>Audio Latency &amp; Calibration</span>
        </span>
        <span className={styles.disclosureMeta}>
          <Badge tone="success">
            {hal ? `Auto-synced · ${hal.roundTripHardwareMs.toFixed(1)} ms RTT` : 'Auto-synced'}
          </Badge>
          {Math.abs(fineTrimMs) >= 0.1 && (
            <Badge tone="accent">Trim {trimText}</Badge>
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
              {hal?.driverBackend ?? 'Native'} Hardware Clock
            </Badge>
            {hal && (
              <Badge tone="neutral">
                {(hal.sampleRate / 1000).toFixed(1)} kHz · {hal.bufferFrames} smp ({hal.bufferMs.toFixed(2)} ms)
              </Badge>
            )}
            <Badge tone={Math.abs(fineTrimMs) < 0.5 ? 'success' : 'accent'}>
              Fine Trim: {trimText}
            </Badge>
          </div>
          <h3 className={styles.title}>Latency Test Bench &amp; Zero-Offset Verification</h3>
          <p className={styles.sub}>
            Hardware latency is auto-compensated on a monotonic clock. Expand only if you connect a wet amp modeler or
            speakers with acoustic air delay and want to measure residual fine trim.
          </p>
        </div>

        <div className={styles.bufferPicker} role="radiogroup" aria-label="Native audio buffer size">
          {BUFFER_OPTIONS.map((size) => {
            const ms = ((size / (hal?.sampleRate ?? 48000)) * 1000).toFixed(2);
            return (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={bufferFrames === size}
                className={`${styles.bufBtn} ${bufferFrames === size ? styles.bufActive : ''}`}
                onClick={() => onChangeBufferFrames(size)}
              >
                <span className="mono-tabular">{size} smp</span>
                <span className={styles.bufSub}>{ms}ms</span>
              </button>
            );
          })}
        </div>
      </div>

      {hal && (
        <div className={styles.halGrid}>
          <div className={styles.halStat}>
            <span className={styles.halLabel}>Input HAL ({hal.inputDeviceName})</span>
            <span className={`${styles.halVal} mono-tabular`}>{hal.inputTotalMs.toFixed(2)} ms</span>
            <span className={`${styles.halDetail} mono-tabular`}>
              buf {hal.bufferFrames} + dev {hal.inputDeviceLatencyFrames} + str {hal.inputStreamLatencyFrames} + safe{' '}
              {hal.inputSafetyOffsetFrames} smp
            </span>
          </div>

          <div className={styles.halStat}>
            <span className={styles.halLabel}>Output HAL ({hal.outputDeviceName})</span>
            <span className={`${styles.halVal} mono-tabular`}>{hal.outputTotalMs.toFixed(2)} ms</span>
            <span className={`${styles.halDetail} mono-tabular`}>
              buf {hal.bufferFrames} + dev {hal.outputDeviceLatencyFrames} + str {hal.outputStreamLatencyFrames} + safe{' '}
              {hal.outputSafetyOffsetFrames} smp
            </span>
          </div>

          <div className={styles.halStat}>
            <span className={styles.halLabel}>Total Hardware RTT (Auto-Canceled)</span>
            <span className={`${styles.halVal} ${styles.halAccent} mono-tabular`}>
              {hal.roundTripHardwareMs.toFixed(2)} ms
            </span>
            <span className={styles.halDetail}>Compensated automatically via Mach host timestamps</span>
          </div>
        </div>
      )}

      <div className={styles.testsGrid}>
        <div className={styles.testBox}>
          <div className={styles.testHead}>
            <div>
              <h4 className={styles.testTitle}>1. Physical Impulse Loopback Ping Test</h4>
              <p className={styles.testDesc}>
                Fires 5 sharp 3 ms impulse pings to measure exact physical round-trip latency and jitter. Hold your
                guitar pickup near your monitor/headphones or patch a loopback on your audio interface.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon="radar"
              disabled={!isEngineRunning || testingLoopback}
              onClick={() => void handleRunLoopback()}
            >
              {testingLoopback ? 'Pinging (5×)…' : 'Run 5-Ping Test'}
            </Button>
          </div>

          {loopbackError && <div className={styles.errText}>{loopbackError}</div>}

          {loopbackResult && (
            <div className={`${styles.resultBox} ${loopbackResult.success ? styles.resOk : styles.resWarn}`}>
              <p className={styles.resMsg}>{loopbackResult.message}</p>
              {loopbackResult.success && (
                <>
                  <div className={`${styles.pingRow} mono-tabular`}>
                    {loopbackResult.pingsMs.map((p, idx) => (
                      <span key={idx} className={styles.pingChip}>
                        #{idx + 1}: {p > 0 ? '+' : ''}
                        {p.toFixed(2)}ms
                      </span>
                    ))}
                  </div>
                  <div className={styles.resActions}>
                    <span className="mono-tabular">
                      Measured RTT: <strong>{loopbackResult.medianRttMs.toFixed(2)} ms</strong> · Jitter:{' '}
                      <strong>±{loopbackResult.jitterMs.toFixed(2)} ms</strong>
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      icon="check"
                      onClick={() => onChangeFineTrimMs(loopbackResult.residualTrimMs)}
                    >
                      Apply {loopbackResult.residualTrimMs > 0 ? '+' : ''}
                      {loopbackResult.residualTrimMs.toFixed(2)}ms Trim → 0.0ms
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
              <h4 className={styles.testTitle}>2. Live 8-Beat Click-Lock Verification</h4>
              <p className={styles.testDesc}>
                Pluck 8 muted open-E quarter notes right on the click to verify real-world alignment (accounts for any
                amp modeler DSP delay on Wet channels or speaker air distance).
              </p>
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
                {isClickVerifying ? `Listening (${clickSamplesMs.length}/8)…` : 'Verify 8 Beats'}
              </Button>
              {fineTrimMs !== 0 && (
                <Button variant="ghost" size="sm" onClick={() => onChangeFineTrimMs(0)}>
                  Reset 0ms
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
                    {ms.toFixed(1)}ms
                  </span>
                ))}
              </div>
              <div className={styles.resActions}>
                <span className="mono-tabular">
                  Median residual: <strong>{clickMedian > 0 ? '+' : ''}{clickMedian.toFixed(1)} ms</strong>
                </span>
                {clickSamplesMs.length >= 4 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onChangeFineTrimMs(Math.round((fineTrimMs + clickMedian) * 10) / 10)}
                  >
                    Trim by {clickMedian > 0 ? '+' : ''}
                    {clickMedian.toFixed(1)}ms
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
}
