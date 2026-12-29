import { describe, expect, it } from 'vitest';
import type { EffectiveBeat } from './beatMapMath';
import {
  buildDiEnvelopeFromAudioBuffer,
  DiEnvelopeRecorder,
  type CapturedDiEnvelope,
  type DiEnvelopeBin,
} from './diEnvelopeRecorder';
import {
  analyzeRecordedTake,
  findOptimalDelayOffsetMs,
} from './takeTimingAnalysis';

function makeBeats(bpm: number, bars: number): EffectiveBeat[] {
  const beatSec = 60 / bpm;
  const beats: EffectiveBeat[] = [];
  for (let i = 0; i < bars * 4 + 1; i += 1) {
    beats.push({
      time: Math.round(i * beatSec * 10_000) / 10_000,
      beatInBar: (i % 4) + 1,
      isDownbeat: i % 4 === 0,
      barIndex: Math.floor(i / 4),
      localBpm: bpm,
      beatsPerBar: 4,
    });
  }
  return beats;
}

function makeSyntheticEnvelope(
  beats: readonly EffectiveBeat[],
  options: {
    readonly globalDelayMs?: number;
    readonly barDelayOverridesMs?: Readonly<Record<number, number>>;
    readonly playbackRate?: number;
  } = {},
): CapturedDiEnvelope {
  const playbackRate = options.playbackRate ?? 1.0;
  const globalDelayMs = options.globalDelayMs ?? 0;
  const durationSong = beats[beats.length - 1]!.time;
  const binWallSec = 0.01;
  const totalWall = durationSong / playbackRate;
  const binCount = Math.floor(totalWall / binWallSec);
  const bins: DiEnvelopeBin[] = [];

  const targetSongTimes: Array<{ time: number; barNumber: number }> = [];
  for (let i = 0; i < beats.length - 1; i += 1) {
    const b = beats[i]!;
    const barNum = b.barIndex + 1;
    const barOffset = options.barDelayOverridesMs?.[barNum] ?? 0;
    const totalDelaySec = ((globalDelayMs + barOffset) / 1000) * playbackRate;
    targetSongTimes.push({ time: b.time + totalDelaySec, barNumber: barNum });
  }

  for (let i = 0; i < binCount; i += 1) {
    const wallTimeSec = i * binWallSec;
    const songTimeSec = wallTimeSec * playbackRate;
    let peak = 0.005;
    for (const target of targetSongTimes) {
      const dtWall = (songTimeSec - target.time) / playbackRate;
      if (dtWall >= -0.005 && dtWall < 0.005) {
        peak = 0.72;
        break;
      }
      if (dtWall >= 0.005 && dtWall < 0.035) {
        peak = Math.max(peak, 0.72 * (1 - dtWall / 0.04));
      }
    }
    bins.push({
      songTimeSec,
      wallTimeSec,
      peak,
      rms: peak * 0.6,
      backingRms: 0.2,
      playbackRate,
    });
  }

  return {
    id: 'test-take',
    label: 'Test Take',
    recordedAtIso: '2026-12-28T20:00:00.000Z',
    sampleIntervalMs: 10,
    durationSec: totalWall,
    songStartSec: 0,
    songEndSec: durationSong,
    bins,
  };
}

describe('takeTimingAnalysis', () => {
  it('detects global wireless delay via findOptimalDelayOffsetMs and locks timing once compensated', () => {
    const beats = makeBeats(140, 4);
    const delayed = makeSyntheticEnvelope(beats, { globalDelayMs: 36 });

    const uncompensated = analyzeRecordedTake(delayed, beats, { delayOffsetMs: 0 });
    expect(uncompensated.overallAvgOffsetMs).not.toBeNull();
    expect(uncompensated.overallAvgOffsetMs!).toBeGreaterThan(25);

    const autoOffset = findOptimalDelayOffsetMs(delayed, beats);
    expect(Math.abs(autoOffset - 36)).toBeLessThanOrEqual(8);

    const compensated = analyzeRecordedTake(delayed, beats, { delayOffsetMs: autoOffset });
    expect(Math.abs(compensated.overallAvgOffsetMs ?? 99)).toBeLessThanOrEqual(8);
    expect(compensated.lockedPct).toBeGreaterThanOrEqual(85);
  });

  it('scales wall-clock timing error accurately at 0.75x slow-down speed', () => {
    const beats = makeBeats(160, 4);
    const slowTake = makeSyntheticEnvelope(beats, { globalDelayMs: 28, playbackRate: 0.75 });

    const analysis = analyzeRecordedTake(slowTake, beats, { delayOffsetMs: 0 });
    expect(analysis.overallAvgOffsetMs).not.toBeNull();
    expect(Math.abs(analysis.overallAvgOffsetMs! - 28)).toBeLessThanOrEqual(10);
  });

  it('flags dragging bars and groups them into actionable loop hints', () => {
    const beats = makeBeats(140, 4);
    const env = makeSyntheticEnvelope(beats, { barDelayOverridesMs: { 3: 32, 4: 34 } });

    const analysis = analyzeRecordedTake(env, beats, { delayOffsetMs: 0 });
    expect(analysis.hints.length).toBeGreaterThanOrEqual(1);
    const topHint = analysis.hints[0]!;
    expect(topHint.primaryIssue).toBe('dragging');
    expect(topHint.startBar).toBe(3);
    expect(topHint.endBar).toBe(4);
  });

  it('skips count-in bins in DiEnvelopeRecorder and builds envelope from AudioBuffer', () => {
    const rec = new DiEnvelopeRecorder();
    rec.start('The Trooper');
    rec.push({ songTimeSec: 0, peak: 0.5, rms: 0.3, playbackRate: 1, isCountInActive: true, wallTimeSec: 0.01 });
    for (let i = 0; i < 25; i += 1) {
      rec.push({
        songTimeSec: i * 0.01,
        peak: i % 5 === 0 ? 0.5 : 0.02,
        rms: 0.1,
        playbackRate: 1,
        isCountInActive: false,
        wallTimeSec: 1.0 + i * 0.01,
      });
    }
    const env = rec.finish();
    expect(env).not.toBeNull();
    expect(env!.bins).toHaveLength(25);

    const fakeData = new Float32Array(48000);
    fakeData[480] = 0.8;
    const fromBuf = buildDiEnvelopeFromAudioBuffer(
      {
        sampleRate: 48000,
        length: 48000,
        numberOfChannels: 1,
        getChannelData: () => fakeData,
      },
      { label: 'Offline WAV' },
    );
    expect(fromBuf).not.toBeNull();
    expect(fromBuf!.bins.length).toBeGreaterThan(50);
  });
});
