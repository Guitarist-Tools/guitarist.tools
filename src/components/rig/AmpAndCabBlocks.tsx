import type { CSSProperties } from 'react';
import type { NamConfig } from '../../domain/pedalboard';
import {
  getAmpHeadHardwareSpec,
  getSpeakerCabHardwareSpec,
  valueToKnobDegrees,
} from './pedalVisuals';
import { useBlockContextTrigger } from './useBlockContextTrigger';
import hw from './PedalHardware.module.css';

interface AmpHeadBlockProps {
  nam: NamConfig;
  profileLabel: string;
  selected: boolean;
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
  onSelect,
  onToggleBypass,
  onContextMenuOpen,
}: AmpHeadBlockProps) {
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
        aria-label={`${spec.brand} ${spec.model} NAM Amplifier (${nam.enabled ? 'active' : 'bypassed'}) — select to configure`}
        onClick={() => {
          if (!ctx.consumeLongPressClick()) onSelect();
        }}
      />
      <span className={hw.ampHandle} aria-hidden="true" />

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
        <span className={hw.ampJack} title="Guitar Input" aria-hidden="true" />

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
            aria-label={nam.enabled ? 'ON — Bypass NAM amp' : 'STBY — Engage NAM amp'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleBypass();
            }}
          >
            {nam.enabled ? 'ON' : 'STBY'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface SpeakerCabBlockProps {
  nam: NamConfig;
  selected: boolean;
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
  onSelect,
  onToggleBypass,
  onContextMenuOpen,
}: SpeakerCabBlockProps) {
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
        aria-label={`${spec.brand} ${spec.model} Speaker Cabinet (${isActive ? 'active' : 'bypassed'}) — select to configure`}
        onClick={() => {
          if (!ctx.consumeLongPressClick()) onSelect();
        }}
      />
      <div
        className={`${hw.cabClothFrame} ${clothClass}`}
        style={{ '--cab-piping': spec.pipingColor } as CSSProperties}
      >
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
          aria-label={isActive ? 'IR ON — Bypass Speaker Cabinet IR' : 'OFF — Engage Speaker Cabinet IR'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass();
          }}
        >
          {isActive ? 'IR ON' : 'OFF'}
        </button>
      </div>
    </div>
  );
}
