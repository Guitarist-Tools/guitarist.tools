import { useI18n } from '../../i18n/useI18n';

const PRESETS = [[4,4], [3,4], [2,4], [5,4], [6,4], [7,4], [6,8], [7,8], [9,8], [12,8]] as const;

export function TimeSignatureSelect({ value, title, onChange }: {
  value: string;
  title?: string;
  onChange: (beats: number, beatType: 4 | 8) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      aria-label={t('tabs.measureTimeSignature')}
      title={title}
      value={value}
      onChange={event => {
        const preset = PRESETS.find(([beats, unit]) => `${beats}/${unit}` === event.target.value);
        if (preset) onChange(preset[0], preset[1]);
      }}
    >
      {!PRESETS.some(([beats, unit]) => `${beats}/${unit}` === value) &&
        <option value={value} disabled={!value}>{value || t('tabs.mixed')}</option>}
      {PRESETS.map(([beats, unit]) => {
        const name = `${beats}/${unit}`;
        return <option key={name} value={name}>{name}</option>;
      })}
    </select>
  );
}
