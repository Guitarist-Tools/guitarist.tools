import type { InstrumentFamily } from '../../domain/modes/types';
import {
  getPedalCatalogItem,
  getPedalDisplayLabel,
  movePedalInSlot,
  removePedalFromBoard,
  togglePedalBypass,
  togglePedalPosition,
  updatePedalParam,
  type GuitarPickupId,
  type PedalboardConfig,
} from '../../domain/pedalboard';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { NamAmpPanel } from '../tabs/NamAmpPanel';
import { NamPedalInspector } from './NamPedalInspector';
import {
  getAmpHeadHardwareSpec,
  PEDAL_HARDWARE,
} from './pedalVisuals';
import { RotaryKnob } from './RotaryKnob';
import styles from './RigBuilder.module.css';

export type SelectedRigBlock =
  | { kind: 'pedal'; id: string }
  | { kind: 'nam-amp' }
  | { kind: 'cab-ir' };

interface RigBlockInspectorProps {
  board: PedalboardConfig;
  selectedBlock: SelectedRigBlock;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  onChangeBoard: (next: PedalboardConfig) => void;
  onRequestDeletePedal?: (pedalId: string, label: string) => void;
}

/**
 * Contextual parameter inspector for whichever pedal, NAM Amp Head, or Speaker Cabinet block
 * is currently selected. Deleting blocks is performed via right-click contextual menu on the board.
 */
const GUITAR_PICKUP_OPTIONS: readonly { value: GuitarPickupId; labelKey: TranslationKey }[] = [
  { value: 'humbucker-bridge', labelKey: 'rig.pickup.bridgeHb' },
  { value: 'humbucker-neck', labelKey: 'rig.pickup.neckHb' },
  { value: 'single-coil', labelKey: 'rig.pickup.singleCoil' },
];

const BASS_PICKUP_OPTIONS: readonly { value: GuitarPickupId; labelKey: TranslationKey }[] = [
  { value: 'p-bass', labelKey: 'rig.pickup.pBass' },
  { value: 'j-bass', labelKey: 'rig.pickup.jBass' },
  { value: 'bass-active-hb', labelKey: 'rig.pickup.activeHb' },
];

export function RigBlockInspector({
  board,
  selectedBlock,
  namStatus,
  onChangeBoard,
  onRequestDeletePedal,
}: RigBlockInspectorProps) {
  const { t } = useI18n();
  const mode = useWorkspaceMode();

  if (selectedBlock.kind === 'nam-amp' || selectedBlock.kind === 'cab-ir') {
    const isAmp = selectedBlock.kind === 'nam-amp';
    const ampSpec = getAmpHeadHardwareSpec(board.nam.activeProfileId);
    const voicing: InstrumentFamily = board.voicing ?? 'guitar';
    const showVoicingToggle = mode.state.instrument === 'bass' || voicing === 'bass';
    const pickupOptions = voicing === 'bass' ? BASS_PICKUP_OPTIONS : GUITAR_PICKUP_OPTIONS;
    const activePickup = pickupOptions.some((o) => o.value === board.pickup)
      ? board.pickup
      : pickupOptions[0]!.value;

    const handleVoicingChange = (nextVoicing: InstrumentFamily) => {
      const nextOpts = nextVoicing === 'bass' ? BASS_PICKUP_OPTIONS : GUITAR_PICKUP_OPTIONS;
      const nextPickup = nextOpts.some((o) => o.value === board.pickup)
        ? board.pickup
        : nextOpts[0]!.value;
      onChangeBoard({
        ...board,
        voicing: nextVoicing,
        pickup: nextPickup,
        nam: nextVoicing === 'bass' ? { ...board.nam, doubleTrack: false } : board.nam,
      });
    };

    return (
      <Card className={styles.inspectorCard}>
        <div className={styles.inspectorHeader}>
          <div className={styles.inspectorTitleWrap}>
            <span
              className={styles.inspectorSwatch}
              style={{ background: isAmp ? ampSpec.panelBg : '#52525b' }}
              aria-hidden="true"
            />
            <div>
              <h2 className={styles.inspectorTitle}>
                {isAmp
                  ? t('rig.inspectorAmpTitle', { brand: ampSpec.brand, model: ampSpec.model })
                  : t('rig.inspectorCabTitle')}
              </h2>
              <p className={styles.inspectorDesc}>
                {t(isAmp ? 'ui.ampHint' : 'ui.cabHint')}
              </p>
            </div>
          </div>

          <div className={styles.inspectorActions}>
            {showVoicingToggle && (
              <SegmentedControl<InstrumentFamily>
                ariaLabel={t('rig.voicing')}
                value={voicing}
                onChange={handleVoicingChange}
                options={[
                  { value: 'guitar', label: t('settings.workspace.guitar') },
                  { value: 'bass', label: t('settings.workspace.bass') },
                ]}
              />
            )}
            <SegmentedControl<GuitarPickupId>
              ariaLabel={t('rig.pickupLabel')}
              value={activePickup}
              onChange={(pickup) => onChangeBoard({ ...board, pickup })}
              options={pickupOptions.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
            />
          </div>
        </div>

        <NamAmpPanel
          board={board}
          engineStatus={namStatus}
          activeSection={isAmp ? 'amp' : 'cab'}
          onChangeBoard={onChangeBoard}
        />
      </Card>
    );
  }

  const pedal = board.pedals.find((p) => p.id === selectedBlock.id);
  if (!pedal) return null;

  const catalog = getPedalCatalogItem(pedal.type);
  const spec = PEDAL_HARDWARE[pedal.type];
  const sameSlot = board.pedals.filter((p) => p.position === pedal.position);
  const slotIdx = sameSlot.findIndex((p) => p.id === pedal.id);
  const headerTitle =
    pedal.type === 'nam' && pedal.namProfileId
      ? `${spec.brand}: ${getPedalDisplayLabel(pedal)}`
      : `${spec.brand} ${spec.title} (${spec.modelCode})`;

  return (
    <Card className={styles.inspectorCard}>
      <div className={styles.inspectorHeader}>
        <div className={styles.inspectorTitleWrap}>
          <span
            className={styles.inspectorSwatch}
            style={{ background: spec.bodyBg }}
            aria-hidden="true"
          />
          <div>
            <h2 className={styles.inspectorTitle}>{headerTitle}</h2>
            <p className={styles.inspectorDesc}>{catalog.description}</p>
          </div>
        </div>

        <div className={styles.inspectorActions}>
          <Button
            variant={pedal.enabled ? 'primary' : 'secondary'}
            size="sm"
            icon="power_settings_new"
            aria-pressed={pedal.enabled}
            className={styles.inspectorPowerBtn}
            onClick={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
          >
            {pedal.enabled ? t('rig.stateEngaged') : t('rig.stateBypassedLabel')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="swap_horiz"
            className={styles.inspectorSlotBtn}
            onClick={() => onChangeBoard(togglePedalPosition(board, pedal.id))}
            title={t('rig.moveSlotTitle')}
          >
            {pedal.position === 'pre' ? t('rig.preToPost') : t('rig.postToPre')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_back"
            disabled={slotIdx <= 0}
            aria-label={t('rig.moveEarlierAria')}
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, -1))}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_forward"
            disabled={slotIdx >= sameSlot.length - 1}
            aria-label={t('rig.moveLaterAria')}
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, 1))}
          />
          <Button
            variant="danger"
            size="sm"
            icon="delete"
            aria-label={t('rig.removeBlockAria', { label: `${spec.brand} ${spec.title}` })}
            onClick={() => {
              if (onRequestDeletePedal) {
                onRequestDeletePedal(pedal.id, `${spec.brand} ${spec.title}`);
              } else {
                onChangeBoard(removePedalFromBoard(board, pedal.id));
              }
            }}
          />
        </div>
      </div>

      <div className={styles.knobInspectorGrid}>
        {catalog.knobs.map((knob) => {
          const val = pedal.params[knob.key] ?? knob.defaultValue;

          return (
            <RotaryKnob
              key={knob.key}
              label={knob.label}
              value={val}
              min={knob.min}
              max={knob.max}
              step={knob.step}
              defaultValue={knob.defaultValue}
              unit={knob.unit}
              displayValue={
                pedal.type === 'nam' && knob.unit === 'dB'
                  ? `${val > 0 ? `+${val}` : val} dB`
                  : undefined
              }
              accentColor={{ light: spec.knobAccentLight, dark: spec.knobAccentDark }}
              bipolar={knob.min < 0 && knob.max > 0}
              size={catalog.knobs.length > 5 ? 'sm' : 'md'}
              onChange={(nextVal) =>
                onChangeBoard(updatePedalParam(board, pedal.id, knob.key, nextVal))
              }
            />
          );
        })}
      </div>

      {pedal.type === 'nam' && (
        <NamPedalInspector board={board} pedal={pedal} onChangeBoard={onChangeBoard} />
      )}
    </Card>
  );
}
