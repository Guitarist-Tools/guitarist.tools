import { describe, expect, it } from 'vitest';
import {
  AUTO_BALANCE_MANUAL_HOLD_MS,
  AUTO_BALANCE_MAX_MASTER,
  AUTO_BALANCE_MIN_MASTER,
  createInitialAutoBalanceState,
  linearToDbfs,
  stepAutoBalance,
} from './autoBalanceMath';

describe('autoBalanceMath', () => {
  it('converts linear amplitudes to bounded dBFS', () => {
    expect(linearToDbfs(0)).toBe(-80);
    expect(linearToDbfs(1)).toBeCloseTo(0, 2);
    expect(linearToDbfs(0.5)).toBeCloseTo(-6.02, 1);
  });

  it('gently attenuates song master volume when the song drowns out the guitar', () => {
    let state = createInitialAutoBalanceState();
    let master = 1.0;

    // Loud mastered song (~-6 dBFS) vs quieter guitar (~-20 dBFS peak -> -23 dB eq)
    for (let i = 0; i < 16; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.1,
        songRms: 0.5,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 1_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    expect(master).toBeLessThan(0.65);
    expect(master).toBeGreaterThanOrEqual(AUTO_BALANCE_MIN_MASTER);
  });

  it('never pumps volume upward during guitar silence or pauses between phrases', () => {
    let state = createInitialAutoBalanceState();
    const initialMaster = 0.55;
    let master = initialMaster;

    for (let i = 0; i < 20; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.002, // room noise floor
        songRms: 0.25,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 1_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    expect(master).toBe(initialMaster);
    expect(state.isAdjusting).toBe(false);
  });

  it('holds steady inside the balanced headroom deadband without hunting', () => {
    let state = createInitialAutoBalanceState();
    let master = 0.7;

    // Guitar peak ~0.5 (-6 dB peak -> -9 dB eq), song RMS ~0.16 (-16 dB) -> 7 dB headroom (inside 5..11 dB band)
    for (let i = 0; i < 12; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.5,
        songRms: 0.16,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 1_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    expect(master).toBe(0.7);
  });

  it('gently recovers song volume when song is far quieter than the guitar and clamps max', () => {
    let state = createInitialAutoBalanceState();
    let master = 0.35;

    for (let i = 0; i < 16; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.65,
        songRms: 0.03,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 1_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    expect(master).toBeGreaterThan(0.35);
    expect(master).toBeLessThanOrEqual(AUTO_BALANCE_MAX_MASTER);
  });

  it('yields during the manual override grace window after user adjusts Master', () => {
    const state = {
      ...createInitialAutoBalanceState(),
      activePlaySec: 1.0,
      manualHoldUntilMs: 5_000 + AUTO_BALANCE_MANUAL_HOLD_MS,
    };
    const res = stepAutoBalance(state, {
      guitarPeak: 0.1,
      songRms: 0.6,
      currentMasterVolume: 0.9,
      dtSec: 0.15,
      nowMs: 6_000,
      isPlaying: true,
    });
    expect(res.adjusted).toBe(false);
    expect(res.nextMasterVolume).toBe(0.9);
    expect(res.nextState.isAdjusting).toBe(false);
  });

  it('does not falsely duck on phrase re-entry after a silent rest', () => {
    let state = createInitialAutoBalanceState();
    let master = 0.7;

    // 1.5 seconds of rest while the song plays
    for (let i = 0; i < 10; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.001,
        songRms: 0.16,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 1_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    // Re-enter with a balanced guitar level (0.5 peak -> -9 dB eq vs -16 dB song = 7 dB headroom)
    for (let i = 0; i < 5; i += 1) {
      const res = stepAutoBalance(state, {
        guitarPeak: 0.5,
        songRms: 0.16,
        currentMasterVolume: master,
        dtSec: 0.15,
        nowMs: 3_000 + i * 150,
        isPlaying: true,
      });
      state = res.nextState;
      master = res.nextMasterVolume;
    }

    expect(master).toBe(0.7);
  });
});
