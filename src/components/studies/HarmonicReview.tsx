import { useState } from 'react';
import type { HarmonicSummary } from '../../domain/harmonicAnalysis';
import { getIntervalName, NOTES } from '../../domain/music';
import { useI18n } from '../../i18n/useI18n';
import styles from './HarmonicReview.module.css';

export default function HarmonicReview({ summary }: { summary: HarmonicSummary }) {
  const { locale, t } = useI18n();
  const [selection, setSelection] = useState(-1);
  const position = summary.positions[selection];
  const totals = NOTES.map((name, pc) => ({ name, pc, attacks: 0, ms: 0 }));
  for (const bucket of position ? [position] : summary.positions) {
    for (const [pc, attacks, ms] of bucket.tones) {
      totals[pc]!.attacks += attacks;
      totals[pc]!.ms += ms;
    }
  }
  const played = totals.filter(({ attacks, ms }) => attacks || ms);
  const maxCount = Math.max(1, ...played.map(({ attacks }) => attacks));
  const maxTime = Math.max(1, ...played.map(({ ms }) => ms));
  const time = new Intl.NumberFormat(locale, {
    style: 'unit', unit: 'second', unitDisplay: 'narrow', maximumFractionDigits: 3,
  });
  return (
    <section className={styles.review} aria-label={t('harmonic.review')}>
      <header className={styles.header}>
        <h2>{t('harmonic.review')}</h2>
        <select
          aria-label={t('exercises.library.progression')}
          value={position ? selection : -1}
          onChange={(e) => setSelection(Number(e.currentTarget.value))}
        >
          <option value={-1}>{t('harmonic.all')}</option>
          {summary.positions.map(({ index, symbol }, i) => (
            <option value={i} key={i}>{index + 1} · {symbol}</option>
          ))}
        </select>
      </header>
      <p>{t('harmonic.estimate')}</p>
      <div aria-live="polite">
        {played.length === 0 ? <p>{t('harmonic.silent')}</p> : (
          <table className={styles.table} aria-label={position?.symbol ?? t('harmonic.all')}>
            <thead>
              <tr>
                <th scope="col">{t('harmonic.note')}</th>
                {position && <th scope="col">{t('chords.transpose.interval')}</th>}
                <th scope="col">{t('harmonic.attacks')}</th>
                <th scope="col">{t('harmonic.duration')}</th>
              </tr>
            </thead>
            <tbody>
              {played.map(({ pc, name, attacks, ms }) => (
                <tr key={pc}>
                  <th scope="row">{name.replace('#', '♯')}</th>
                  {position && <td>{getIntervalName(pc, position.rootPc).replace('b', '♭')}</td>}
                  <td>
                    <span className={styles.count} style={{ width: `${100 * attacks / maxCount}%` }} />
                    {attacks}
                  </td>
                  <td>
                    <span className={styles.duration} style={{ width: `${100 * ms / maxTime}%` }} />
                    {time.format(ms / 1000)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
