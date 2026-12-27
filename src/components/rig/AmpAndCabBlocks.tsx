import type { CSSProperties } from 'react';
import type { NamConfig } from '../../domain/pedalboard';
import { useI18n } from '../../i18n/useI18n';
import {
  getAmpHeadHardwareSpec,
  getSpeakerCabHardwareSpec,
  valueToKnobDegrees,
} from './pedalVisuals';
import { useBlockContextTrigger } from './useBlockContextTrigger';
import hw from './PedalHardware.module.css';

function formatDspLoadBadge(pct: number): string {
  return pct < 0.1 ? '<0.1%' : `${pct.toFixed(1)}%`;
}

function dspLoadTierClass(pct: number): string {
  if (pct < 15) return hw.dspLoadLow ?? '';
  if (pct < 35) return hw.dspLoadMid ?? '';
  return hw.dspLoadHigh ?? '';
}

interface AmpHeadBlockProps {
  nam: NamConfig;
  profileLabel: string;
  selected: boolean;
  dspLoadPct?: number | null;
  onSelect: () => void;
  onToggleBypass: () => void;
  onContextMenuOpen: (x: number, y: number) => void;
}

/**
 * Realistic HTML/CSS guitar amplifier head (tolex cabinet, leather carry handle, brand grille weave,
 * metallic control faceplate, 5 live-rotating amp knobs, jewel pilot lamp, and POWER switch).
 */
export function AmpHeadBlock({
  nam,
  profileLabel,
  selected,
  dspLoadPct = null,
  onSelect,
  onToggleBypass,
  onContextMenuOpen,
}: AmpHeadBlockProps) {
  const { t } = useI18n();
  const spec = getAmpHeadHardwareSpec(nam.activeProfileId);
  const grilleClass = hw[`grille_${spec.grilleStyle}` as keyof typeof hw] ?? hw.grille_marshall;

  const ampKnobs = [
    { label: 'In', deg: valueToKnobDegrees(nam.inputDb, -12, 12) },
    { label: 'Bass', deg: valueToKnobDegrees(nam.bass, 0, 100) },
    { label: 'Mid', deg: valueToKnobDegrees(nam.mid, 0, 100) },
    { label: 'Treb', deg: valueToKnobDegrees(nam.treble, 0, 100) },
    { label: 'Out', deg: valueToKnobDegrees(nam.outputDb, -12, 12) },
  ];

  const capClass =
    spec.knobStyle === 'chicken-white'
      ? hw['cap_white-cap']
      : spec.knobStyle === 'fender-skirt'
        ? hw['cap_fender-skirt']
        : hw['cap_silver-cap'];

  const ctx = useBlockContextTrigger({ onOpen: onContextMenuOpen });

  return (
    <div
      className={[
        hw.ampHead,
        hw.blockInteractive,
        selected ? hw.blockSelected : '',
        !nam.enabled ? hw.blockBypassed : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ background: spec.tolexBg }}
      onContextMenu={ctx.onContextMenu}
      onPointerDown={ctx.onPointerDown}
      onPointerMove={ctx.onPointerMove}
      onPointerUp={ctx.onPointerUp}
      onPointerCancel={ctx.onPointerCancel}
      onKeyDown={ctx.onKeyDown}
    >
      <button
        type="button"
        className={hw.blockSelectOverlay}
        aria-pressed={selected}
        aria-label={t('rig.namAmpAria', {
          brand: spec.brand,
          model: spec.model,
          state: t(nam.enabled ? 'rig.stateActive' : 'rig.stateBypassed'),
        })}
        onClick={() => {
          if (!ctx.consumeLongPressClick()) onSelect();
        }}
      />
      <span className={hw.ampHandle} aria-hidden="true" />
      {dspLoadPct !== null && (
        <span
          className={`${hw.dspLoadBadge} ${dspLoadTierClass(dspLoadPct)}`}
          aria-hidden="true"
        >
          {formatDspLoadBadge(dspLoadPct)}
        </span>
      )}

      <div
        className={`${hw.ampGrilleWindow} ${grilleClass}`}
        style={{ '--amp-piping': spec.pipingColor } as CSSProperties}
      >
        <span className={hw.ampBrandLogo}>{spec.brand}</span>
        <span className={hw.ampModelTag} title={profileLabel}>
          {spec.brand === 'NAM' && profileLabel ? profileLabel : spec.model}
        </span>
      </div>

      <div
        className={hw.ampFaceplate}
        style={{ background: spec.panelBg, color: spec.panelInk }}
      >
        <span className={hw.ampJack} title={t('rig.guitarInputTitle')} aria-hidden="true" />

        <div className={hw.ampKnobBank} aria-hidden="true">
          {ampKnobs.map((k) => (
            <span key={k.label} className={hw.ampMiniKnob} title={k.label}>
              <span
                className={`${hw.knobCap} ${capClass}`}
                style={{ '--knob-deg': `${k.deg}deg` } as CSSProperties}
              />
            </span>
          ))}
        </div>

        <div className={hw.ampPowerGroup}>
          <span
            className={`${hw.ampJewel} ${nam.enabled ? hw.ampJewelOn : ''}`}
            style={{ '--jewel-color': spec.jewelColor } as CSSProperties}
            aria-hidden="true"
          />
          <button
            type="button"
            data-block-switch="true"
            className={hw.ampPowerSwitch}
            aria-pressed={nam.enabled}
            aria-label={t(nam.enabled ? 'rig.ampPowerOnAria' : 'rig.ampPowerStbyAria')}
            onClick={(e) => {
              e.stopPropagation();
              onToggleBypass();
            }}
          >
            {t(nam.enabled ? 'rig.ampOn' : 'rig.ampStby')}
          </button>
        </div>
      </div>
    </div>
  );
}

interface SpeakerCabBlockProps {
  nam: NamConfig;
  selected: boolean;
  dspLoadPct?: number | null;
  onSelect: () => void;
  onToggleBypass: () => void;
  onContextMenuOpen: (x: number, y: number) => void;
}

/**
 * Realistic HTML/CSS guitar speaker cabinet (4×12 or 2×12 visible acoustic speaker cones
 * with glossy dust caps behind woven grille cloth, tolex shell, and metallic brand badge).
 */
export function SpeakerCabBlock({
  nam,
  selected,
  dspLoadPct = null,
  onSelect,
  onToggleBypass,
  onContextMenuOpen,
}: SpeakerCabBlockProps) {
  const { t } = useI18n();
  const spec = getSpeakerCabHardwareSpec(nam.activeIrId, nam.activeIrName);
  const clothClass = hw[`cloth_${spec.clothStyle}` as keyof typeof hw] ?? hw['cloth_mesa-jute'];
  const isActive = nam.enabled && nam.cabEnabled;
  const ctx = useBlockContextTrigger({ onOpen: onContextMenuOpen });

  return (
    <div
      className={[
        hw.speakerCab,
        hw.blockInteractive,
        selected ? hw.blockSelected : '',
        !isActive ? hw.blockBypassed : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onContextMenu={ctx.onContextMenu}
      onPointerDown={ctx.onPointerDown}
      onPointerMove={ctx.onPointerMove}
      onPointerUp={ctx.onPointerUp}
      onPointerCancel={ctx.onPointerCancel}
      onKeyDown={ctx.onKeyDown}
    >
      <button
        type="button"
        className={hw.blockSelectOverlay}
        aria-pressed={selected}
        aria-label={t('rig.speakerCabAria', {
          brand: spec.brand,
          model: spec.model,
          state: t(isActive ? 'rig.stateActive' : 'rig.stateBypassed'),
        })}
        onClick={() => {
          if (!ctx.consumeLongPressClick()) onSelect();
        }}
      />
      <div
        className={`${hw.cabClothFrame} ${clothClass}`}
        style={{ '--cab-piping': spec.pipingColor } as CSSProperties}
      >
        {dspLoadPct !== null && (
          <span
            className={`${hw.dspLoadBadge} ${dspLoadTierClass(dspLoadPct)}`}
            aria-hidden="true"
          >
            {formatDspLoadBadge(dspLoadPct)}
          </span>
        )}
        <div
          className={spec.speakerCount === 4 ? hw.speakerGrid4 : hw.speakerGrid2}
          aria-hidden="true"
        >
          {Array.from({ length: spec.speakerCount }, (_, idx) => (
            <span
              key={idx}
              className={`${hw.speakerCone} ${spec.speakerCount === 2 ? hw.speakerConeLg : ''}`}
            />
          ))}
        </div>

        <span
          className={hw.cabNameplate}
          style={{ background: spec.badgeBg, color: spec.badgeInk }}
        >
          {spec.brand}
        </span>
      </div>

      <div className={hw.cabFooterRow}>
        <span>{spec.model}</span>
        <button
          type="button"
          data-block-switch="true"
          className={hw.cabBypassBtn}
          aria-pressed={isActive}
          aria-label={t(isActive ? 'rig.cabIrOnAria' : 'rig.cabIrOffAria')}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass();
          }}
        >
          {t(isActive ? 'rig.cabIrOn' : 'rig.cabOff')}
        </button>
      </div>
    </div>
  );
}
