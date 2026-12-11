/**
 * Pure DSP controller for continuous Song-vs-Guitar Auto-Balance.
 *
 * Keeps the backing song mix sitting cleanly below the guitarist's playing level
 * so the guitar remains clearly audible without sudden pumping or silence-driven drift.
 */

export const AUTO_BALANCE_MIN_MASTER = 0.15;
export const AUTO_BALANCE_MAX_MASTER = 1.15;
export const AUTO_BALANCE_NOISE_FLOOR_DB = -80;
/** Guitar level above which we treat the user as actively playing (ignoring room hum/noise). */
export const AUTO_BALANCE_GUITAR_ACTIVE_DB = -38;
/** Song RMS above which we treat the song as actively sounding (ignoring silent intros/breaks). */
export const AUTO_BALANCE_SONG_ACTIVE_DB = -42;
/** Required continuous active playing time (s) before adjusting so stray clicks/bumps don't trigger. */
export const AUTO_BALANCE_MIN_ACTIVE_SEC = 0.25;
/** Target headroom: keep song RMS at least 5 dB below guitar level. */
export const AUTO_BALANCE_TARGET_HEADROOM_DB = 5.0;
/** Upper deadband margin: only recover upward if song sits >11 dB below guitar. */
export const AUTO_BALANCE_RECOVERY_MARGIN_DB = 11.0;
/** Maximum smooth attenuation rate (dB/sec) when song is too loud. */
export const AUTO_BALANCE_MAX_DOWN_DB_PER_SEC = 3.5;
/** Maximum gentle recovery rate (dB/sec) when song is much quieter than guitar. */
export const AUTO_BALANCE_MAX_UP_DB_PER_SEC = 0.8;
/** Grace period (ms) after manual Master slider drag where auto-balance yields to the user. */
export const AUTO_BALANCE_MANUAL_HOLD_MS = 4_000;

export interface AutoBalanceState {
  readonly smoothedGuitarDb: number;
  readonly smoothedSongDb: number;
  readonly activePlaySec: number;
  readonly manualHoldUntilMs: number;
  readonly isAdjusting: boolean;
}

export interface AutoBalanceStepInput {
  readonly guitarPeak: number;
  readonly songRms: number;
  readonly currentMasterVolume: number;
  readonly dtSec: number;
  readonly nowMs: number;
  readonly isPlaying: boolean;
}

export interface AutoBalanceStepResult {
  readonly nextState: AutoBalanceState;
  readonly nextMasterVolume: number;
  readonly adjusted: boolean;
}

export function createInitialAutoBalanceState(): AutoBalanceState {
  return {
    smoothedGuitarDb: AUTO_BALANCE_NOISE_FLOOR_DB,
    smoothedSongDb: AUTO_BALANCE_NOISE_FLOOR_DB,
    activePlaySec: 0,
    manualHoldUntilMs: 0,
    isAdjusting: false,
  };
}

export function linearToDbfs(amplitude: number): number {
  if (!Number.isFinite(amplitude) || amplitude <= 1e-4) {
    return AUTO_BALANCE_NOISE_FLOOR_DB;
  }
  const db = 20 * Math.log10(Math.min(amplitude, 4));
  return Math.max(AUTO_BALANCE_NOISE_FLOOR_DB, db);
}

export function dbDeltaToLinearScale(deltaDb: number): number {
  return Math.pow(10, deltaDb / 20);
}

/**
 * Computes one smooth Auto-Balance step given current guitar peak and song mix RMS.
 */
export function stepAutoBalance(
  state: AutoBalanceState,
  input: AutoBalanceStepInput,
): AutoBalanceStepResult {
  const safeMaster = Number.isFinite(input.currentMasterVolume)
    ? Math.max(0, Math.min(1.5, input.currentMasterVolume))
    : 1.0;
  const dt = Math.max(0.02, Math.min(0.5, Number.isFinite(input.dtSec) ? input.dtSec : 0.15));

  if (!input.isPlaying || safeMaster <= 0.001) {
    return {
      nextState: {
        ...state,
        activePlaySec: 0,
        isAdjusting: false,
      },
      nextMasterVolume: safeMaster,
      adjusted: false,
    };
  }

  // Convert guitar peak to approximate RMS-equivalent level (~3 dB crest factor compensation
  // relative to dense mastered mixes) for fair loudness comparison.
  const rawGuitarDb = linearToDbfs(input.guitarPeak) - 3.0;
  const rawSongDb = linearToDbfs(input.songRms);

  const guitarActive = rawGuitarDb > AUTO_BALANCE_GUITAR_ACTIVE_DB;
  const songActive = rawSongDb > AUTO_BALANCE_SONG_ACTIVE_DB;
  const activePlaySec = guitarActive && songActive ? state.activePlaySec + dt : 0;

  // Exponential moving average (~300 ms time constant) for musical, pump-free metering.
  // On phrase re-entry (inactive -> active), snap-initialize guitar level so prior silence decay
  // never tricks the controller into a false downward duck.
  const alpha = 1 - Math.exp(-dt / 0.3);
  const enteringPhrase = state.activePlaySec === 0 && guitarActive;
  const smoothedGuitarDb =
    enteringPhrase || state.smoothedGuitarDb <= AUTO_BALANCE_NOISE_FLOOR_DB + 0.5
      ? rawGuitarDb
      : guitarActive
        ? state.smoothedGuitarDb + alpha * (rawGuitarDb - state.smoothedGuitarDb)
        : state.smoothedGuitarDb;
  const smoothedSongDb =
    state.smoothedSongDb <= AUTO_BALANCE_NOISE_FLOOR_DB + 0.5
      ? rawSongDb
      : state.smoothedSongDb + alpha * (rawSongDb - state.smoothedSongDb);

  if (
    activePlaySec < AUTO_BALANCE_MIN_ACTIVE_SEC ||
    input.nowMs < state.manualHoldUntilMs
  ) {
    return {
      nextState: {
        ...state,
        smoothedGuitarDb,
        smoothedSongDb,
        activePlaySec,
        isAdjusting: false,
      },
      nextMasterVolume: safeMaster,
      adjusted: false,
    };
  }

  const targetSongDb = smoothedGuitarDb - AUTO_BALANCE_TARGET_HEADROOM_DB;
  const minSongDb = smoothedGuitarDb - AUTO_BALANCE_RECOVERY_MARGIN_DB;

  let deltaDb = 0;
  if (smoothedSongDb > targetSongDb) {
    // Song is louder than target headroom: attenuate smoothly proportional to overshoot.
    const overshootDb = smoothedSongDb - targetSongDb;
    const maxStep = AUTO_BALANCE_MAX_DOWN_DB_PER_SEC * dt;
    deltaDb = -Math.min(maxStep, overshootDb * 0.45);
  } else if (smoothedSongDb < minSongDb) {
    // Song sits well below guitar: gently recover so the backing track stays present.
    const deficitDb = minSongDb - smoothedSongDb;
    const maxStep = AUTO_BALANCE_MAX_UP_DB_PER_SEC * dt;
    deltaDb = Math.min(maxStep, deficitDb * 0.25);
  }

  if (Math.abs(deltaDb) < 0.03) {
    return {
      nextState: {
        ...state,
        smoothedGuitarDb,
        smoothedSongDb,
        activePlaySec,
        isAdjusting: false,
      },
      nextMasterVolume: safeMaster,
      adjusted: false,
    };
  }

  const rawNext = safeMaster * dbDeltaToLinearScale(deltaDb);
  const clampedNext = Math.max(
    AUTO_BALANCE_MIN_MASTER,
    Math.min(AUTO_BALANCE_MAX_MASTER, rawNext),
  );
  const roundedNext = Math.round(clampedNext * 1000) / 1000;
  const adjusted = Math.abs(roundedNext - safeMaster) >= 0.003;

  return {
    nextState: {
      ...state,
      smoothedGuitarDb,
      smoothedSongDb,
      activePlaySec,
      isAdjusting: adjusted,
    },
    nextMasterVolume: adjusted ? roundedNext : safeMaster,
    adjusted,
  };
}
