import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import styles from './RigBuilder.module.css';

interface RigPresetPickerProps {
  onOpenEditor: () => void;
  editorButtonLabel?: string;
  buttonClassName?: string;
}

/**
 * Compact universal sound-preset switcher for Tab Builder, Tab Player, and Workout Sessions.
 * Lets guitarists and bassists pick any saved or factory Rig Preset in one click, or open the visual Rig editor.
 */
export function RigPresetPicker({
  onOpenEditor,
  editorButtonLabel,
  buttonClassName,
}: RigPresetPickerProps) {
  const { t } = useI18n();
  const { data, selectRigPreset } = usePractice();
  const isBassMode =
    data.pedalboard.voicing ? data.pedalboard.voicing === 'bass' : data.workspaceMode?.instrument === 'bass';
  const activeValue = data.savedRigs.some((r) => r.id === data.activeRigId)
    ? (data.activeRigId ?? '')
    : '';
  const userRigs = data.savedRigs.filter((r) => !r.isFactory);
  const factoryRigs = data.savedRigs.filter((r) => r.isFactory);

  return (
    <div className={styles.rigPickerWrap}>
      <select
        className={styles.rigPickerSelect}
        value={activeValue}
        aria-label={
          isBassMode ? t('rig.pickerSelectBassAria') : t('rig.pickerSelectGuitarAria')
        }
        title={
          isBassMode ? t('rig.pickerSwitchBassTitle') : t('rig.pickerSwitchGuitarTitle')
        }
        onChange={(e) => {
          if (e.target.value) selectRigPreset(e.target.value);
        }}
      >
        {!activeValue && <option value="">{t('rig.customRigSuffix')}</option>}
        {userRigs.length > 0 && (
          <optgroup label={t('rig.userPresets')}>
            {userRigs.map((rig) => (
              <option key={rig.id} value={rig.id}>
                ★ {rig.name}
              </option>
            ))}
          </optgroup>
        )}
        {factoryRigs.length > 0 && (
          <optgroup label={t('rig.factoryPresets')}>
            {factoryRigs.map((rig) => (
              <option key={rig.id} value={rig.id}>
                {rig.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <button
        type="button"
        className={buttonClassName}
        onClick={onOpenEditor}
        title={t('rig.pickerConfigureTitle')}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          settings_input_component
        </span>
        <span>{editorButtonLabel ?? t('tabs.rig')}</span>
      </button>
    </div>
  );
}
