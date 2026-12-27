import type { CSSProperties, DragEvent } from 'react';
import { getPedalCatalogItem, getPedalDisplayLabel, type PedalInstance } from '../../domain/pedalboard';
import { useI18n } from '../../i18n/useI18n';
import { PEDAL_HARDWARE, valueToKnobDegrees, type PedalHardwareSpec } from './pedalVisuals';
import { useBlockContextTrigger } from './useBlockContextTrigger';
import hw from './PedalHardware.module.css';

interface StompboxPedalProps {
  pedal: PedalInstance;
  selected?: boolean;
  preview?: boolean;
  isDragging?: boolean;
  dropEdge?: 'before' | 'after' | null;
  dspLoadPct?: number | null;
  onSelect?: () => void;
  onToggleBypass?: () => void;
  onContextMenuOpen?: (x: number, y: number) => void;
  onDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: DragEvent<HTMLDivElement>) => void;
}

function renderControlFace(pedal: PedalInstance, spec: PedalHardwareSpec) {
  const catalog = getPedalCatalogItem(pedal.type);

  if (spec.knobLayout === 'eq7') {
    const bands = ['bass', 'bass', 'mid', 'mid', 'mid', 'treble', 'treble', 'treble'];
    return (
      <div className={hw.eqFaderBank} aria-hidden="true">
        {bands.map((key, idx) => {
          const val = pedal.params[key] ?? 50;
          const topPct = Math.max(14, Math.min(86, 100 - val));
          return (
            <div key={idx} className={hw.eqSlot}>
              <span className={hw.eqCap} style={{ top: `${topPct}%` }} />
            </div>
          );
        })}
      </div>
    );
  }

  const knobs = catalog.knobs;
  const displayKnobs =
    spec.knobLayout === 'single'
      ? knobs.slice(0, 1)
      : spec.knobLayout === 'pair'
        ? knobs.slice(0, 2)
        : spec.knobLayout === 'row4'
          ? [...knobs, { key: '_mode', label: 'Mode', min: 0, max: 100, step: 1, defaultValue: 65 }]
          : knobs.slice(0, 3);

  const layoutClass =
    spec.knobLayout === 'single'
      ? hw.knobs_single
      : spec.knobLayout === 'pair'
        ? hw.knobs_pair
        : spec.knobLayout === 'triangle3'
          ? hw.knobs_triangle3
          : spec.knobLayout === 'row4'
            ? hw.knobs_row4
            : hw.knobs_row3;

  const sizeClass =
    spec.knobLayout === 'single'
      ? hw.knobLg
      : spec.knobLayout === 'row4'
        ? hw.knobSm
        : '';

  const concentricClass = spec.knobLayout === 'concentric3' ? hw.knobConcentric : '';
  const capClass = hw[`cap_${spec.knobCap}` as keyof typeof hw] ?? hw['cap_silver-cap'];

  return (
    <div className={layoutClass} aria-hidden="true">
      {displayKnobs.map((knob) => {
        const val = pedal.params[knob.key] ?? knob.defaultValue;
        const deg = valueToKnobDegrees(val, knob.min, knob.max);
        return (
          <span
            key={knob.key}
            className={`${hw.knobBody} ${sizeClass} ${concentricClass}`}
            title={`${knob.label}: ${val}`}
          >
            <span
              className={`${hw.knobCap} ${capClass}`}
              style={{ '--knob-deg': `${deg}deg` } as CSSProperties}
            />
          </span>
        );
      })}
    </div>
  );
}

function renderNameplate(spec: PedalHardwareSpec, enabled: boolean) {
  if (spec.chassis === 'rat') {
    return (
      <div className={hw.nameplate}>
        <span className={hw.brandScript}>{spec.brand}</span>
        <div className={hw.ratWordmark}>
          <span>R</span>
          <span style={{ position: 'relative' }}>
            A
            <span
              className={`${hw.ledBulb} ${enabled ? hw.ledBulbOn : ''}`}
              style={{
                position: 'absolute',
                top: '54%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                width: '0.3rem',
                height: '0.3rem',
              }}
              aria-hidden="true"
            />
          </span>
          <span>T</span>
        </div>
      </div>
    );
  }

  if (spec.chassis === 'mxr') {
    return (
      <div className={hw.nameplate}>
        <span className={`${hw.pedalName} ${hw.pedalItalic}`}>{spec.title}</span>
        <span className={hw.mxrBoxLogo}>{spec.brand}</span>
      </div>
    );
  }

  if (spec.chassis === 'ehx') {
    return (
      <div className={`${hw.nameplate} ${hw.ehxBanner}`}>
        <span className={hw.pedalName}>{spec.title}</span>
        <span className={hw.brandScript}>{spec.brand}</span>
      </div>
    );
  }

  return (
    <div className={hw.nameplate}>
      <span className={hw.brandScript}>{spec.brand}</span>
      <span
        className={`${hw.pedalName} ${spec.chassis === 'klon' || spec.modelCode === 'FRV-1' ? hw.pedalItalic : ''}`}
      >
        {spec.title}
      </span>
      <span className={hw.pedalCode}>{spec.modelCode}</span>
    </div>
  );
}

/**
 * Renders any of the 14 iconic guitar pedals with brand-accurate hardware geometry
 * (MXR, Ibanez TS808, Klon Centaur, EHX Big Muff Pi, ProCo RAT, and Boss compact enclosures).
 * Also supports `preview` mode for rendering live miniature pedals inside the Add Block catalog.
 */
export function StompboxPedal({
  pedal,
  selected = false,
  preview = false,
  isDragging = false,
  dropEdge = null,
  dspLoadPct = null,
  onSelect,
  onToggleBypass,
  onContextMenuOpen,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: StompboxPedalProps) {
  const { t } = useI18n();
  const baseSpec = PEDAL_HARDWARE[pedal.type];
  const spec: PedalHardwareSpec =
    pedal.type === 'nam' && !preview
      ? {
          ...baseSpec,
          title: pedal.namProfileId ? getPedalDisplayLabel(pedal) : t('rig.namPedalUnassigned'),
        }
      : baseSpec;
  const vars = {
    '--p-bg': spec.bodyBg,
    '--p-hi': spec.bodyHi,
    '--p-ink': spec.inkColor,
    '--p-accent': spec.accentInk,
  } as CSSProperties;

  const ctx = useBlockContextTrigger({ disabled: preview, onOpen: onContextMenuOpen });
  const chassisClass = hw[`chassis_${spec.chassis}` as keyof typeof hw] ?? '';
  const body = (
    <div
      draggable={!preview}
      className={[
        hw.pedalShell,
        spec.isWide ? hw.pedalWide : '',
        spec.topJacks ? hw.pedalTopJacks : hw.pedalSideJacks,
        chassisClass,
        preview ? '' : hw.blockInteractive,
        preview ? '' : hw.blockDraggable,
        selected ? hw.blockSelected : '',
        !pedal.enabled ? hw.blockBypassed : '',
        isDragging ? hw.blockDragging : '',
        dropEdge === 'before' ? hw.dropBefore : '',
        dropEdge === 'after' ? hw.dropAfter : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
      onDragStart={preview ? undefined : onDragStart}
      onDragEnd={preview ? undefined : onDragEnd}
      onDragOver={preview ? undefined : onDragOver}
      onDrop={preview ? undefined : onDrop}
      onContextMenu={preview ? undefined : ctx.onContextMenu}
      onPointerDown={preview ? undefined : ctx.onPointerDown}
      onPointerMove={preview ? undefined : ctx.onPointerMove}
      onPointerUp={preview ? undefined : ctx.onPointerUp}
      onPointerCancel={preview ? undefined : ctx.onPointerCancel}
      onKeyDown={preview ? undefined : ctx.onKeyDown}
    >
      {!preview && dspLoadPct !== null && (
        <span
          className={`${hw.dspLoadBadge} ${
            dspLoadPct < 15 ? hw.dspLoadLow : dspLoadPct < 35 ? hw.dspLoadMid : hw.dspLoadHigh
          }`}
          aria-hidden="true"
        >
          {dspLoadPct < 0.1 ? '<0.1%' : `${dspLoadPct.toFixed(1)}%`}
        </span>
      )}
      {!preview && (
        <button
          type="button"
          className={hw.blockSelectOverlay}
          aria-pressed={selected}
          aria-label={t('rig.stompboxAria', {
            brand: spec.brand,
            title: spec.title,
            state: t(pedal.enabled ? 'rig.stateEngagedLower' : 'rig.stateBypassed'),
          })}
          onClick={() => {
            if (!ctx.consumeLongPressClick()) onSelect?.();
          }}
        />
      )}
      {spec.chassis === 'boss' ? (
        <div className={hw.bossTopBay}>
          <div className={hw.ledIndicatorRow}>
            <span className={`${hw.ledBulb} ${pedal.enabled ? hw.ledBulbOn : ''}`} aria-hidden="true" />
            <span className={hw.microLabel} aria-hidden="true">CHECK</span>
          </div>
          {renderControlFace(pedal, spec)}
        </div>
      ) : (
        <div className={hw.openControlArea}>
          {spec.chassis !== 'rat' && (
            <div className={hw.ledIndicatorRow}>
              <span className={`${hw.ledBulb} ${pedal.enabled ? hw.ledBulbOn : ''}`} aria-hidden="true" />
            </div>
          )}
          {renderControlFace(pedal, spec)}
        </div>
      )}

      {renderNameplate(spec, pedal.enabled)}

      {preview ? (
        spec.chassis === 'boss' ? (
          <span className={hw.bossTread} aria-hidden="true">
            {pedal.enabled ? t('rig.ampOn') : t('rig.pedalBypassBadge')}
          </span>
        ) : spec.chassis === 'ibanez' ? (
          <span className={hw.stompSwitchArea} aria-hidden="true">
            <span className={hw.ibanezSquareSwitch} />
          </span>
        ) : (
          <span className={hw.stompSwitchArea} aria-hidden="true">
            <span className={hw.chromeStompBtn} />
          </span>
        )
      ) : spec.chassis === 'boss' ? (
        <button
          type="button"
          data-block-switch="true"
          className={hw.bossTread}
          aria-pressed={pedal.enabled}
          aria-label={t(pedal.enabled ? 'rig.pedalPowerOnAria' : 'rig.pedalPowerBypassAria', {
            title: spec.title,
          })}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass?.();
          }}
        >
          {pedal.enabled ? t('rig.ampOn') : t('rig.pedalBypassBadge')}
        </button>
      ) : spec.chassis === 'ibanez' ? (
        <button
          type="button"
          data-block-switch="true"
          className={hw.stompSwitchArea}
          aria-pressed={pedal.enabled}
          aria-label={t(pedal.enabled ? 'rig.pedalPowerOnAria' : 'rig.pedalPowerBypassAria', {
            title: spec.title,
          })}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass?.();
          }}
        >
          <span className={hw.ibanezSquareSwitch} aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          data-block-switch="true"
          className={hw.stompSwitchArea}
          aria-pressed={pedal.enabled}
          aria-label={t(pedal.enabled ? 'rig.pedalPowerOnAria' : 'rig.pedalPowerBypassAria', {
            title: spec.title,
          })}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass?.();
          }}
        >
          <span className={hw.chromeStompBtn} aria-hidden="true" />
        </button>
      )}
    </div>
  );

  if (!preview) return body;

  return (
    <div className={hw.previewFrame} aria-hidden="true">
      <div className={spec.isWide ? hw.previewScalerWide : hw.previewScaler}>{body}</div>
    </div>
  );
}
