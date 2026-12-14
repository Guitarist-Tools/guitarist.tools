import type { Meter, Study } from '../../domain/studies';
import { meterKey } from '../../domain/studyMetronome';
import { studyMeterAt } from '../../domain/studyTimeline';
import { validMeter } from '../../domain/studyValidation';
import type { TranslateFn } from '../../i18n/useI18n';

export type SemitoneDirection = 'down' | 'up';

/** Combine an unsigned semitone amount and direction without ever producing -0. */
export function signedSemitones(amount: number, direction: SemitoneDirection): number {
  const magnitude = Math.abs(amount);
  return magnitude ? magnitude * (direction === 'down' ? -1 : 1) : 0;
}

function formatSigned(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`;
}

function hasCustomAccentGroups(meter: Meter): boolean {
  return validMeter(meter) && meter.groups.length > 1 && meter.groups.some(group => group > 1);
}

/** Build the concise summary shown in the collapsed Arrangement section header. */
export function formatArrangementSummary(study: Study): string {
  const written = study.tab?.bars.length
    ? study.tab.bars.map((_, index) => studyMeterAt(study, index))
    : study.meters;
  const firstMeter = written[0] ?? study.meters[0]!;
  const firstKey = meterKey(firstMeter);
  const firstGroups = firstMeter.groups.join('+');
  const uniformSignature = written.every(meter => meterKey(meter) === firstKey);
  const uniformGroups = uniformSignature
    && written.every(meter => meter.groups.join('+') === firstGroups);

  let meterLabel: string;
  if (!uniformSignature || !uniformGroups) {
    meterLabel = `${firstKey} …`;
  } else if (hasCustomAccentGroups(firstMeter)) {
    meterLabel = `${firstKey} (${firstGroups})`;
  } else {
    meterLabel = firstKey;
  }

  const parts = [meterLabel, `${study.bpm} BPM`];
  if (study.beat[0] !== 1 || study.beat[1] !== 4) {
    parts.push(`${study.beat[0]}/${study.beat[1]}`);
  }
  return parts.join(' · ');
}

/** Build the concise summary shown in the collapsed Playback and sequence header. */
export function formatPlaybackSummary(study: Study, t: TranslateFn): string {
  return [
    study.countIn > 0 && `${t('songs.countIn')} ${study.countIn}`,
    study.repeats > 1 && `${t('harmonic.reps')} ${study.repeats}`,
    study.loop && t('common.loop'),
    study.click && t('metronome.click'),
    study.backing && t('study.backing'),
    study.echo && t('displacement.echo'),
    study.advancePosition && t('study.advance'),
    study.transpose !== 0 && `${t('chords.transpose.title')} ${formatSigned(study.transpose)}`,
    study.rotation !== 0 && `${t('study.rotation')} ${formatSigned(study.rotation)}`,
  ].filter(Boolean).join(' · ');
}
