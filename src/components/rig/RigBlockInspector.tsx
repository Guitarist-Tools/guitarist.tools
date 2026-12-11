import type { CSSProperties } from 'react';
import type { InstrumentFamily } from '../../domain/modes/types';
import {
  getPedalCatalogItem,
  movePedalInSlot,
  removePedalFromBoard,
  togglePedalBypass,
  togglePedalPosition,
  updatePedalParam,
  type GuitarPickupId,
  type PedalboardConfig,
} from '../../domain/pedalboard';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import type { RigAuditionControls } from '../../audio/guitarSynth';
import { useI18n } from '../../i18n/useI18n';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Button, Card, SegmentedControl } from '../ui/Primitives';
import { NamAmpPanel } from '../tabs/NamAmpPanel';
import {
  getAmpHeadHardwareSpec,
  PEDAL_HARDWARE,
  valueToKnobDegrees,
} from './pedalVisuals';
import styles from './RigBuilder.module.css';

export type SelectedRigBlock =
  | { kind: 'pedal'; id: string }
  | { kind: 'nam-amp' }
  | { kind: 'cab-ir' };

interface RigBlockInspectorProps {
  board: PedalboardConfig;
  selectedBlock: SelectedRigBlock;
  namStatus: { state: 'idle' | 'loading' | 'ready' | 'error'; message?: string };
  auditionControls?: RigAuditionControls;
  onChangeBoard: (next: PedalboardConfig) => void;
  onRequestDeletePedal?: (pedalId: string, label: string) => void;
}

/**
 * Contextual parameter inspector for whichever pedal, NAM Amp Head, or Speaker Cabinet block
 * is currently selected. Deleting blocks is performed via right-click contextual menu on the board.
 */
const GUITAR_PICKUP_OPTIONS: readonly { value: GuitarPickupId; label: string }[] = [
  { value: 'humbucker-bridge', label: 'Bridge HB' },
  { value: 'humbucker-neck', label: 'Neck HB' },
  { value: 'single-coil', label: 'Single Coil' },
];

const BASS_PICKUP_OPTIONS: readonly { value: GuitarPickupId; label: string }[] = [
  { value: 'p-bass', label: 'P-Bass' },
  { value: 'j-bass', label: 'J-Bass' },
  { value: 'bass-active-hb', label: 'Active HB' },
];

export function RigBlockInspector({
  board,
  selectedBlock,
  namStatus,
  auditionControls,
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
                  ? `${ampSpec.brand} ${ampSpec.model} — Neural Amp Modeler`
                  : 'Speaker Cabinet Impulse Response (IR)'}
              </h2>
              <p className={styles.inspectorDesc}>
                {isAmp
                  ? getRuntimeCapabilities().isTone3000Available
                    ? 'Select a bundled TONE3000 .nam amp capture, import custom .nam files, and shape gain, gate, EQ, and pickup voicing.'
                    : 'Select a bundled .nam amp capture, import custom .nam files, and shape gain, gate, EQ, and pickup voicing.'
                  : 'Pair your NAM amp head with a bundled .wav speaker cabinet IR or import your own impulse response.'}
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
              options={[...pickupOptions]}
            />
          </div>
        </div>

        <NamAmpPanel
          board={board}
          engineStatus={namStatus}
          defaultTone3000Format={isAmp ? 'nam' : 'ir'}
          auditionControls={auditionControls}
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
            <h2 className={styles.inspectorTitle}>
              {spec.brand} {spec.title} ({spec.modelCode})
            </h2>
            <p className={styles.inspectorDesc}>{catalog.description}</p>
          </div>
        </div>

        <div className={styles.inspectorActions}>
          <Button
            variant={pedal.enabled ? 'primary' : 'secondary'}
            size="sm"
            icon="power_settings_new"
            onClick={() => onChangeBoard(togglePedalBypass(board, pedal.id))}
          >
            {pedal.enabled ? 'Engaged' : 'Bypassed'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="swap_horiz"
            onClick={() => onChangeBoard(togglePedalPosition(board, pedal.id))}
            title="Move block between Front of Amp (Pre) and FX Loop (Post)"
          >
            {pedal.position === 'pre' ? 'Pre-Amp → FX Loop' : 'FX Loop → Pre-Amp'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_back"
            disabled={slotIdx <= 0}
            aria-label="Move block earlier in signal chain"
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, -1))}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="arrow_forward"
            disabled={slotIdx >= sameSlot.length - 1}
            aria-label="Move block later in signal chain"
            onClick={() => onChangeBoard(movePedalInSlot(board, pedal.id, 1))}
          />
          <Button
            variant="danger"
            size="sm"
            icon="delete"
            aria-label={`Remove ${spec.brand} ${spec.title}`}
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
          const deg = valueToKnobDegrees(val, knob.min, knob.max);
          const rangeId = `rig-knob-${pedal.id}-${knob.key}`;
          const isLightBody =
            spec.bodyBg === '#eef1f6' || spec.bodyBg === '#e7e1d1' || spec.bodyBg === '#c8cdd5';
          const sliderVars = {
            '--attr-min': knob.min,
            '--attr-max': knob.max,
            '--control-value': val,
            '--slider-fill-color': isLightBody ? 'var(--accent-primary)' : spec.bodyBg,
          } as CSSProperties;

          return (
            <div key={knob.key} className={styles.knobControlBox}>
              <div className={styles.largeKnob} aria-hidden="true">
                <span
                  className={styles.largeKnobCap}
                  style={{ '--knob-deg': `${deg}deg` } as CSSProperties}
                />
              </div>
              <div className={styles.knobSliderCol}>
                <label htmlFor={rangeId} className={styles.knobSliderMeta}>
                  <span>{knob.label}</span>
                  <span className="mono-tabular">
                    {val}
                    {knob.unit ?? ''}
                  </span>
                </label>
                <input
                  id={rangeId}
                  type="range"
                  className={styles.knobRange}
                  style={sliderVars}
                  min={knob.min}
                  max={knob.max}
                  step={knob.step}
                  value={val}
                  aria-valuetext={`${val}${knob.unit ?? ''}`}
                  onChange={(e) =>
                    onChangeBoard(updatePedalParam(board, pedal.id, knob.key, Number(e.target.value)))
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
