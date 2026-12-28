import type { PickStrokeKind, TabBeatType, TabColumn, TupletDivision } from './tabModel';
import { stepsToDurationId, type NoteDurationId } from './tabBuilder';
import { computeBarColumnGeometry } from './tabSheetLayout';

export interface RhythmStem {
  readonly key: string;
  readonly x: number;
  readonly yTop: number;
  readonly yBottom: number;
  readonly isDotted: boolean;
  readonly isDoubleDotted?: boolean;
  readonly staccato?: boolean;
  readonly accent?: boolean;
  readonly heavyAccent?: boolean;
  readonly pickStroke?: PickStrokeKind;
}

export interface RhythmBeamLine {
  readonly key: string;
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly thickness: number;
}

export interface RhythmFlag {
  readonly key: string;
  readonly path: string;
}

export interface RhythmTripletBracket {
  readonly key: string;
  readonly x1: number;
  readonly x2: number;
  readonly midX: number;
  readonly label?: string;
}

export interface RhythmRest {
  readonly key: string;
  readonly x: number;
  readonly duration: NoteDurationId;
  readonly dotted: boolean;
}

export interface BarRhythmGeometry {
  readonly stems: readonly RhythmStem[];
  readonly beams: readonly RhythmBeamLine[];
  readonly flags: readonly RhythmFlag[];
  readonly triplets: readonly RhythmTripletBracket[];
  readonly rests: readonly RhythmRest[];
}

interface RhythmEvent {
  readonly step: number;
  readonly x: number;
  readonly durSteps: number;
  readonly sixteenths: number;
  readonly dotted: boolean;
  readonly doubleDotted: boolean;
  readonly tuplet?: TupletDivision;
  readonly staccato: boolean;
  readonly accent: boolean;
  readonly heavyAccent: boolean;
  readonly pickStroke?: PickStrokeKind;
}

function isDottedSixteenths(sixteenths: number): boolean {
  return (
    (sixteenths >= 2.75 && sixteenths <= 3.35) || // dotted 8th (3)
    (sixteenths >= 5.5 && sixteenths <= 6.5) || // dotted quarter (6)
    (sixteenths >= 11 && sixteenths <= 13) // dotted half (12)
  );
}

function isBeamable(sixteenths: number): boolean {
  return sixteenths <= 2.5;
}

/**
 * Computes 1:1 pixel-space stems, Guitar-Pro-style half-bar/beat beams, curved musical flags,
 * and dotted-note augmentation dots for one measure.
 */
export function computeBarRhythmGeometry(
  columns: readonly TabColumn[],
  stepsPerBar: number,
  beats: number,
  staffInnerWidthPx: number,
  zoom = 1,
  beatType: TabBeatType = 4,
  stepOffset = 0,
): BarRhythmGeometry {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const n = Math.max(1, columns.length);
  const colGeom = computeBarColumnGeometry(columns, staffInnerWidthPx);
  const stepW = staffInnerWidthPx / n;
  const safeBeats = Math.max(1, beats || 4);
  const sixteenthsPerStep = (safeBeats * 16 / beatType) / Math.max(1, stepsPerBar || n);
  const beatSteps = Math.max(1, (stepsPerBar || n) / safeBeats);

  const yBottom = 19.0 * safeZoom;
  const yFullTop = 2.0 * safeZoom;
  const yHalfTop = 9.0 * safeZoom;

  const events: RhythmEvent[] = [];
  const rests: RhythmRest[] = [];
  const meter = { beats: safeBeats, beatType, stepsPerBar: stepsPerBar || n };
  let soundingUntil = 0;
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i]!;
    const x = colGeom.centers[i] ?? (i + 0.5) * stepW;
    if (col.notes.length === 0) {
      const duration = col.restDurationSteps;
      if (i >= soundingUntil && duration !== undefined && Number.isFinite(duration) && duration > 0) {
        const restSixteenths = duration * sixteenthsPerStep;
        const dotted = [0.75, 1.5, 3, 6, 12, 24].some((d) => Math.abs(restSixteenths - d) < 1e-4);
        rests.push({
          key: `rest-${i}`,
          x,
          duration: stepsToDurationId(dotted ? duration / 1.5 : duration, meter),
          dotted,
        });
        soundingUntil = Math.max(soundingUntil, i + duration);
      }
      continue;
    }
    for (const note of col.notes) soundingUntil = Math.max(soundingUntil, i + (note.durationSteps ?? 1));
    const minDurSteps = col.notes.reduce(
      (acc, note) => Math.min(acc, note.durationSteps ?? 1),
      Infinity,
    );
    const durSteps = Math.max(1, minDurSteps);
    const tupletNote = col.notes.find((note) => note.tuplet !== undefined);
    events.push({
      step: i,
      x,
      durSteps,
      sixteenths: durSteps * sixteenthsPerStep,
      dotted: col.notes.some((note) => Boolean(note.dotted)),
      doubleDotted: col.notes.some((note) => Boolean(note.doubleDotted)),
      tuplet: tupletNote?.tuplet,
      staccato: col.notes.some((note) => Boolean(note.staccato)),
      accent: col.notes.some((note) => Boolean(note.accent)),
      heavyAccent: col.notes.some((note) => Boolean(note.heavyAccent)),
      pickStroke: col.pickStroke,
    });
  }

  const stems: RhythmStem[] = [];
  for (const ev of events) {
    if (ev.sixteenths >= 14) continue; // Whole notes have no stem
    stems.push({
      key: `stem-${ev.step}`,
      x: ev.x,
      yTop: ev.sixteenths >= 7 ? yHalfTop : yFullTop,
      yBottom,
      isDotted: ev.dotted || isDottedSixteenths(ev.sixteenths),
      isDoubleDotted: ev.doubleDotted || undefined,
      staccato: ev.staccato || undefined,
      accent: ev.accent || undefined,
      heavyAccent: ev.heavyAccent || undefined,
      pickStroke: ev.pickStroke,
    });
  }

  // Group beamable notes: 8th-note runs beam per half-bar in 4/4; 16th-note runs beam per beat.
  const beamGroups: RhythmEvent[][] = [];
  let curGroup: RhythmEvent[] = [];

  const flushGroup = () => {
    if (curGroup.length > 0) {
      beamGroups.push(curGroup);
      curGroup = [];
    }
  };

  for (const ev of events) {
    if (!isBeamable(ev.sixteenths)) {
      flushGroup();
      continue;
    }

    if (curGroup.length === 0) {
      curGroup.push(ev);
      continue;
    }

    const prev = curGroup[curGroup.length - 1]!;
    const hasRestGap = ev.step > prev.step + prev.durSteps + 0.01;
    const hasSixteenth = ev.sixteenths <= 1.25 || curGroup.some((g) => g.sixteenths <= 1.25);
    const spanSteps = !hasSixteenth && safeBeats === 4 ? beatSteps * 2 : beatSteps;
    const prevBucket = Math.floor((prev.step + stepOffset) / spanSteps);
    const curBucket = Math.floor((ev.step + stepOffset) / spanSteps);

    if (hasRestGap || curBucket !== prevBucket) {
      flushGroup();
    }
    curGroup.push(ev);
  }
  flushGroup();

  const beams: RhythmBeamLine[] = [];
  const flags: RhythmFlag[] = [];
  const primaryY = yBottom;
  const secondaryY = yBottom - 4.0 * safeZoom;
  const tertiaryY = yBottom - 7.6 * safeZoom;
  const primaryThick = 2.1 * safeZoom;
  const secondaryThick = 1.7 * safeZoom;
  const tertiaryThick = 1.45 * safeZoom;

  for (let gIdx = 0; gIdx < beamGroups.length; gIdx += 1) {
    const grp = beamGroups[gIdx]!;
    if (grp.length === 1) {
      const ev = grp[0]!;
      const x = ev.x;
      const dx1 = 4.2 * safeZoom;
      const dx2 = 6.2 * safeZoom;
      const dx3 = 4.0 * safeZoom;
      flags.push({
        key: `flag8-${gIdx}`,
        path: `M ${x.toFixed(1)} ${primaryY.toFixed(1)} C ${(x + dx1).toFixed(1)} ${(primaryY - 2 * safeZoom).toFixed(1)}, ${(x + dx2).toFixed(1)} ${(primaryY - 6 * safeZoom).toFixed(1)}, ${(x + dx3).toFixed(1)} ${(primaryY - 10.5 * safeZoom).toFixed(1)}`,
      });
      if (ev.sixteenths <= 1.25) {
        flags.push({
          key: `flag16-${gIdx}`,
          path: `M ${x.toFixed(1)} ${secondaryY.toFixed(1)} C ${(x + dx1).toFixed(1)} ${(secondaryY - 2 * safeZoom).toFixed(1)}, ${(x + dx2).toFixed(1)} ${(secondaryY - 5.5 * safeZoom).toFixed(1)}, ${(x + dx3).toFixed(1)} ${(secondaryY - 9.5 * safeZoom).toFixed(1)}`,
        });
      }
      if (ev.sixteenths <= 0.65) {
        flags.push({
          key: `flag32-${gIdx}`,
          path: `M ${x.toFixed(1)} ${tertiaryY.toFixed(1)} C ${(x + dx1).toFixed(1)} ${(tertiaryY - 1.8 * safeZoom).toFixed(1)}, ${(x + dx2).toFixed(1)} ${(tertiaryY - 4.8 * safeZoom).toFixed(1)}, ${(x + dx3).toFixed(1)} ${(tertiaryY - 8.2 * safeZoom).toFixed(1)}`,
        });
      }
      continue;
    }

    beams.push({
      key: `beam8-${gIdx}`,
      x1: grp[0]!.x,
      x2: grp[grp.length - 1]!.x,
      y: primaryY,
      thickness: primaryThick,
    });

    // Secondary 16th beams & tertiary 32nd beams / partial stubs
    for (let i = 0; i < grp.length; i += 1) {
      const ev = grp[i]!;
      if (ev.sixteenths > 1.25) continue;
      const next = grp[i + 1];
      const prev = grp[i - 1];
      if (next && next.sixteenths <= 1.25) {
        beams.push({
          key: `beam16-${gIdx}-${ev.step}`,
          x1: ev.x,
          x2: next.x,
          y: secondaryY,
          thickness: secondaryThick,
        });
      } else if (!prev || prev.sixteenths > 1.25) {
        const stubLen = Math.min(5.5 * safeZoom, stepW * 0.45);
        const dir = next ? 1 : -1;
        beams.push({
          key: `stub16-${gIdx}-${ev.step}`,
          x1: ev.x,
          x2: ev.x + dir * stubLen,
          y: secondaryY,
          thickness: secondaryThick,
        });
      }

      if (ev.sixteenths <= 0.65) {
        if (next && next.sixteenths <= 0.65) {
          beams.push({
            key: `beam32-${gIdx}-${ev.step}`,
            x1: ev.x,
            x2: next.x,
            y: tertiaryY,
            thickness: tertiaryThick,
          });
        } else if (!prev || prev.sixteenths > 0.65) {
          const stubLen = Math.min(5 * safeZoom, stepW * 0.45);
          const dir = next ? 1 : -1;
          beams.push({
            key: `stub32-${gIdx}-${ev.step}`,
            x1: ev.x,
            x2: ev.x + dir * stubLen,
            y: tertiaryY,
            thickness: tertiaryThick,
          });
        }
      }
    }
  }

  // Build general tuplet brackets (`└─ 3/5/6/7 ─┘`) across consecutive same-tuplet events
  const triplets: RhythmTripletBracket[] = [];
  let tripRun: RhythmEvent[] = [];
  let activeTuplet: TupletDivision | undefined;
  const flushTriplet = () => {
    if (tripRun.length === 0 || !activeTuplet) return;
    const x1 = tripRun[0]!.x - 2 * safeZoom;
    const x2 = tripRun[tripRun.length - 1]!.x + 2 * safeZoom;
    triplets.push({
      key: `trip-${tripRun[0]!.step}`,
      x1,
      x2: Math.max(x1 + 8 * safeZoom, x2),
      midX: (x1 + Math.max(x1 + 8 * safeZoom, x2)) / 2,
      label: String(activeTuplet),
    });
    tripRun = [];
    activeTuplet = undefined;
  };
  for (const ev of events) {
    if (ev.tuplet) {
      if (activeTuplet && activeTuplet !== ev.tuplet) flushTriplet();
      activeTuplet = ev.tuplet;
      tripRun.push(ev);
      if (tripRun.length >= ev.tuplet) flushTriplet();
    } else {
      flushTriplet();
    }
  }
  flushTriplet();

  return { stems, beams, flags, triplets, rests };
}
