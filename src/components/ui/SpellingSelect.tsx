import { normalizeAccidentalStyle, type AccidentalStyle } from '../../domain/exercisePrefs';
import { useI18n } from '../../i18n/useI18n';

interface SpellingSelectProps {
  readonly className?: string;
  readonly value: AccidentalStyle;
  readonly onChange: (value: AccidentalStyle) => void;
}

export function SpellingSelect({ className, value, onChange }: SpellingSelectProps) {
  const { t } = useI18n();
  return (
    <label className={className}>
      <span>{t('explorer.accidentals')}</span>
      <select value={value} onChange={(event) => onChange(normalizeAccidentalStyle(event.target.value))}>
        <option value="auto">{t('explorer.accAuto')}</option>
        <option value="sharps">♯</option>
        <option value="flats">♭</option>
      </select>
    </label>
  );
}
