import { useMemo } from 'react';
import {
  createPedalInstance,
  PEDAL_CATALOG,
  type PedalCategory,
  type PedalInstance,
  type PedalSlotPosition,
  type PedalTypeId,
} from '../../domain/pedalboard';
import { ModalDialog } from '../ui/Primitives';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { PEDAL_HARDWARE } from './pedalVisuals';
import { StompboxPedal } from './StompboxPedal';
import styles from './RigBuilder.module.css';

interface AddBlockModalProps {
  open: boolean;
  targetPosition: PedalSlotPosition;
  onSelectType: (type: PedalTypeId, position: PedalSlotPosition) => void;
  onClose: () => void;
}

const GROUPS: readonly { category: PedalCategory; labelKey: TranslationKey }[] = [
  { category: 'drive', labelKey: 'rig.catDrive' },
  { category: 'dynamics', labelKey: 'rig.catDynamics' },
  { category: 'modulation', labelKey: 'rig.catModulation' },
];

/**
 * Add-block catalog modal rendering live miniature HTML+CSS replicas of every iconic pedal
 * alongside its description so users see the exact hardware before dropping it onto a rail.
 */
export function AddBlockModal({
  open,
  targetPosition,
  onSelectType,
  onClose,
}: AddBlockModalProps) {
  const { t } = useI18n();
  const previewInstances = useMemo(() => {
    const map = {} as Record<PedalTypeId, PedalInstance>;
    for (const item of PEDAL_CATALOG) {
      map[item.type] = createPedalInstance(item.type, {
        id: `preview-${item.type}`,
        enabled: true,
      });
    }
    return map;
  }, []);

  return (
    <ModalDialog
      open={open}
      size="xl"
      title={t('rig.addPedalTo', {
        rail: t(targetPosition === 'pre' ? 'rig.railPre' : 'rig.railPost'),
      })}
      onClose={onClose}
    >
      <div className={styles.catalogGroups}>
        {GROUPS.map((group) => (
          <div key={group.category}>
            <div className={styles.catalogGroupTitle}>{t(group.labelKey)}</div>
            <div className={styles.catalogGrid}>
              {PEDAL_CATALOG.filter((p) => p.category === group.category).map((item) => {
                const hw = PEDAL_HARDWARE[item.type];
                return (
                  <button
                    key={item.type}
                    type="button"
                    className={styles.catalogItem}
                    onClick={() => {
                      onSelectType(item.type, targetPosition);
                      onClose();
                    }}
                  >
                    <StompboxPedal pedal={previewInstances[item.type]} preview />
                    <span className={styles.catalogCopy}>
                      <strong>
                        {hw.brand} {hw.title}
                      </strong>
                      <span className="mono-tabular" style={{ fontSize: '0.62rem', color: 'var(--text-muted)' }}>
                        {hw.modelCode}
                      </span>
                      <small>{item.description}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </ModalDialog>
  );
}
