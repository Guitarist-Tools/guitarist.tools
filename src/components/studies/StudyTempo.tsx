import { memo, useRef, useState } from 'react';
import type { Fraction } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { commitNumericDraft, sanitizeNumericDraft } from '../builder/numericDraftUtils';
import styles from './Study.module.css';

const MIN_BPM = 20;
const MAX_BPM = 400;

export interface BeatNoteSpec {
  readonly base: 'half' | 'quarter' | 'eighth' | 'sixteenth';
  readonly dotted: boolean;
}

const BEAT_NOTE_MAP = new Map<number, BeatNoteSpec>([
  [1 / 2, { base: 'half', dotted: false }],
  [1 / 4, { base: 'quarter', dotted: false }],
  [1 / 8, { base: 'eighth', dotted: false }],
  [1 / 16, { base: 'sixteenth', dotted: false }],
  [3 / 4, { base: 'half', dotted: true }],
  [3 / 8, { base: 'quarter', dotted: true }],
  [3 / 16, { base: 'eighth', dotted: true }],
  [3 / 32, { base: 'sixteenth', dotted: true }],
]);

export function BeatNoteIcon({ base, dotted }: BeatNoteSpec) {
  const isHollow = base === 'half';
  const hasOneFlag = base === 'eighth' || base === 'sixteenth';
  const hasTwoFlags = base === 'sixteenth';
  return (
    <svg
      className={styles.tempoIcon}
      viewBox="0 0 20 22"
      aria-hidden="true"
      focusable="false"
    >
      <ellipse
        cx="6.5"
        cy="17"
        rx="4.1"
        ry="2.9"
        transform="rotate(-22 6.5 17)"
        fill={isHollow ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth={isHollow ? 1.75 : 0}
      />
      <line
        x1="10.1"
        y1="16"
        x2="10.1"
        y2="2.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      {hasOneFlag && (
        <path
          d="M10.1 2.8 C14.5 4.2 15.6 7.8 13.8 11"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      )}
      {hasTwoFlags && (
        <path
          d="M10.1 7.3 C14.5 8.7 15.6 12.1 13.8 15.1"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      )}
      {dotted && <circle cx="15.5" cy="17" r="1.65" fill="currentColor" />}
    </svg>
  );
}

interface ReadoutProps {
  readonly beat: Fraction;
  readonly bpm: number;
  readonly className?: string;
}

/**
 * Passive live tempo readout displaying the score's beat unit as a crisp SVG
 * note icon alongside the effective rounded BPM (e.g. `♩ = 88 BPM`).
 */
export const StudyTempoReadout = memo(function StudyTempoReadout({ beat, bpm, className }: ReadoutProps) {
  const [n, d] = beat;
  const noteSpec = BEAT_NOTE_MAP.get(n / d);
  return (
    <span className={className} aria-hidden="true">
      <span className={styles.tempoMark}>
        {noteSpec ? <BeatNoteIcon base={noteSpec.base} dotted={noteSpec.dotted} /> : `${n}/${d}`}
        <span>=</span>
      </span>
      <span className="mono-tabular">{Math.round(bpm)}</span>
      <span>BPM</span>
    </span>
  );
});

interface Props {
  beat: Fraction;
  value: number;
  disabled: boolean;
  compact?: boolean;
  onChange: (bpm: number) => void;
}

/**
 * Tempo input displaying the score's beat unit as a crisp cross-platform SVG
 * note icon alongside a draft-committed, WCAG-accessible BPM spinbutton.
 */
export const StudyTempo = memo(function StudyTempo({ beat, value, disabled, compact = false, onChange }: Props) {
  const { t } = useI18n();
  const [n, d] = beat;
  const noteSpec = BEAT_NOTE_MAP.get(n / d);
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);

  const updateDraft = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const commit = (raw: string) => {
    const next = commitNumericDraft(raw, value, MIN_BPM, MAX_BPM, false);
    updateDraft(null);
    if (next !== value) onChange(next);
  };

  return (
    <label className={styles.tempo} title={compact ? `${t('common.tempo')} (BPM)` : undefined}>
      <span className={styles.tempoMark} aria-hidden="true">
        {noteSpec ? <BeatNoteIcon base={noteSpec.base} dotted={noteSpec.dotted} /> : `${n}/${d}`}
        <span>=</span>
      </span>
      <input
        type="text"
        role="spinbutton"
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-valuemin={MIN_BPM}
        aria-valuemax={MAX_BPM}
        aria-valuenow={value}
        aria-label={`${t('common.tempo')} (BPM) · ${beat.join('/')}`}
        value={draft ?? String(value)}
        onChange={e => updateDraft(sanitizeNumericDraft(e.currentTarget.value, false))}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            if (draftRef.current !== null) {
              e.preventDefault();
              e.stopPropagation();
              updateDraft(null);
            }
            return;
          }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (draftRef.current !== null) commit(draftRef.current);
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = commitNumericDraft(
              draftRef.current ?? String(value),
              value,
              MIN_BPM,
              MAX_BPM,
              false,
            );
            const step = e.shiftKey ? 5 : 1;
            const next = Math.max(
              MIN_BPM,
              Math.min(MAX_BPM, base + (e.key === 'ArrowUp' ? step : -step)),
            );
            updateDraft(null);
            if (next !== value) onChange(next);
          }
        }}
        onBlur={() => {
          if (draftRef.current !== null) commit(draftRef.current);
        }}
      />
      {!compact && 'BPM'}
    </label>
  );
});
