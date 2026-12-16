import type { VoicingOptions } from '../../domain/sequenceVoicings';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import styles from './SequenceVoicings.module.css';

interface VoicingFiltersProps {
  options: VoicingOptions;
  from: number;
  to: number;
  numFrets: number;
  strings: readonly number[];
  effectiveStrings: readonly number[] | undefined;
  onChange: (patch: VoicingOptions, reset?: boolean) => void;
  onToggleString: (stringNumber: number) => void;
}

function VoicingSelectFields({
  options, from, to, numFrets, onChange,
}: Pick<VoicingFiltersProps, 'options' | 'from' | 'to' | 'numFrets' | 'onChange'>) {
  const { t } = useI18n();
  const fretOptions = Array.from({ length: numFrets + 1 }, (_, i) => <option key={i}>{i}</option>);

  return <div className={styles.fields}>
    <label>{t('chords.editor.spacing')}
      <select value={options.spacing ?? 'written'}
        onChange={e => onChange({ spacing: e.target.value as VoicingOptions['spacing'] })}>
        <option value="written">{t('voicing.written')}</option>
        {(['any', 'close', 'spread'] as const).map(k => (
          <option key={k} value={k}>{t(`chords.editor.${k}`)}</option>
        ))}
      </select>
    </label>
    <label>{t('voicing.bass')}
      <select value={options.bass ?? 'free'}
        onChange={e => onChange({ bass: e.target.value as VoicingOptions['bass'] })}>
        <option value="free">{t('voicing.allow')}</option>
        <option value="keep">{t('voicing.preserve')}</option>
        <option value="root" disabled={options.root === 'rootless'}>{t('voicing.root')}</option>
      </select>
    </label>
    <label>{t('voicing.rootPolicy')}
      <select value={options.root ?? ''}
        onChange={e => onChange({ root: (e.target.value || undefined) as VoicingOptions['root'] })}>
        <option value="">{t('voicing.written')}</option>
        <option value="include">{t('voicing.include')}</option>
        <option value="optional">{t('voicing.optional')}</option>
        <option value="rootless" disabled={options.bass === 'root'}>{t('chords.editor.rootless')}</option>
      </select>
    </label>
    <label>{t('voicing.priority')}
      <select value={options.priority ?? 'voices'}
        onChange={e => onChange({ priority: e.target.value as VoicingOptions['priority'] })}>
        <option value="voices">{t('voicing.voices')}</option>
        <option value="hand">{t('voicing.hand')}</option>
      </select>
    </label>
    <div className={styles.rangeField}>{t('explorer.mask.fretRange')}
      <div className={styles.range}>
        <select aria-label={t('markers.from')} value={from} onChange={e => {
          const n = Number(e.target.value);
          onChange({ range: [n, Math.max(n, to)] });
        }}>{fretOptions}</select>
        <span aria-hidden="true">–</span>
        <select aria-label={t('markers.to')} value={to} onChange={e => {
          const n = Number(e.target.value);
          onChange({ range: [Math.min(n, from), n] });
        }}>{fretOptions}</select>
      </div>
    </div>
  </div>;
}

/** Filter controls for voice-leading spacing, bass policy, priority, fret range, and strings. */
export function VoicingFilters(props: VoicingFiltersProps) {
  const { t } = useI18n();
  const { options, strings, effectiveStrings, onChange, onToggleString } = props;

  return <>
    <VoicingSelectFields {...props} />
    <div className={styles.actions}>
      <div className={styles.strings} role="group" aria-label={t('builder.strings')}>
        {t('builder.strings')}
        {strings.map(n => (
          <button type="button" key={n}
            aria-pressed={!effectiveStrings || effectiveStrings.includes(n)}
            onClick={() => onToggleString(n)}>{n}</button>
        ))}
      </div>
      <label>
        <input type="checkbox" checked={!!options.extensions}
          onChange={e => onChange({ extensions: e.target.checked })} />
        {t('voicing.extensions')}
      </label>
      <label>
        <input type="checkbox" checked={options.loop ?? true}
          onChange={e => onChange({ loop: e.target.checked })} />
        {t('voicing.loop')}
      </label>
      <Button size="sm" variant="ghost" onClick={() => onChange({}, true)}>{t('common.reset')}</Button>
    </div>
  </>;
}
