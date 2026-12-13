import {
  attachProportionalStage,
  renderAppSidebarHtml,
  resolveMockText,
  subscribeMockLocale,
  type LandingInstrument,
} from './landingMockShell';

export interface RigFacadeController {
  readonly setInstrument: (inst: LandingInstrument) => void;
}

function renderGuitarHardwareHtml(): string {
  const topRail = resolveMockText(
    'mock.rig.topRail',
    'TOP RAIL · AMP HEAD, SPEAKER CABINET & FX LOOP (POST)',
  );
  const bottomRail = resolveMockText(
    'mock.rig.bottomRail',
    'BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)',
  );
  const addFx = resolveMockText('mock.rig.addFx', 'Add FX');
  const addPedal = resolveMockText('mock.rig.addPedal', 'Add Pedal');

  return `
    <div class="gmr-rail-section gmr-rail-top">
      <div class="gmr-rail-head gm-desktop-only">
        <span class="gmr-rail-label" data-i18n="mock.rig.topRail" data-i18n-dynamic="true">${topRail}</span>
        <span class="gmr-rail-flow">AMP HEAD → SPEAKER CAB → POST FX → STEREO OUT</span>
      </div>
      <div class="gmr-rail-track">
        <!-- EVH 5150 III 100W Amp Head -->
        <div class="gmr-amp-head gmr-selected gmr-static-hw gmr-mob-amp">
          <span class="gmr-amp-handle"></span>
          <div class="gmr-amp-grille">
            <span class="gmr-amp-brand">EVH</span>
            <span class="gmr-amp-model">5150 III · 100W</span>
          </div>
          <div class="gmr-amp-faceplate">
            <span class="gmr-amp-jack"></span>
            <div class="gmr-amp-knobs">
              <span class="gmr-amp-knob" style="--deg:-12deg"></span>
              <span class="gmr-amp-knob" style="--deg:18deg"></span>
              <span class="gmr-amp-knob" style="--deg:0deg"></span>
              <span class="gmr-amp-knob" style="--deg:28deg"></span>
              <span class="gmr-amp-knob" style="--deg:10deg"></span>
            </div>
            <div class="gmr-amp-power">
              <span class="gmr-amp-jewel"></span>
              <span class="gmr-amp-on">ON</span>
            </div>
          </div>
        </div>

        <span class="gmr-arrow gmr-mob-arrow2">→</span>

        <!-- MESA 4x12 Rectifier Speaker Cabinet -->
        <div class="gmr-cab gmr-static-hw gmr-mob-cab">
          <div class="gmr-cab-cloth">
            <div class="gmr-cones-4">
              <span class="gmr-cone"></span>
              <span class="gmr-cone"></span>
              <span class="gmr-cone"></span>
              <span class="gmr-cone"></span>
            </div>
            <span class="gmr-cab-badge">MESA</span>
          </div>
          <div class="gmr-cab-footer">
            <span>4×12 RECTIFIER</span>
            <span class="gmr-cab-ir-pill">IR ON</span>
          </div>
        </div>

        <span class="gmr-arrow gm-desktop-only">→</span>

        <!-- Fender '63 Reverb FRV-1 (clickable bypass toggle) -->
        <button type="button" class="gmr-pedal gmr-pedal-frv gmr-bypassed gm-desktop-only" data-rig-pedal aria-pressed="false" title="Toggle Fender '63 Reverb bypass">
          <div class="gmr-boss-bay">
            <span class="gmr-boss-check">CHECK</span>
            <div class="gmr-knob-row3">
              <span class="gmr-stomp-knob" style="--deg:-30deg"></span>
              <span class="gmr-stomp-knob" style="--deg:12deg"></span>
              <span class="gmr-stomp-knob" style="--deg:-55deg"></span>
            </div>
          </div>
          <div class="gmr-pedal-plate">
            <span class="gmr-pedal-brand">FENDER</span>
            <span class="gmr-pedal-title gmr-italic">’63 Reverb</span>
            <span class="gmr-pedal-code">FRV-1</span>
          </div>
          <div class="gmr-boss-pad" data-rig-pedal-state>BYPASS</div>
        </button>

        <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
          <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
          <span data-i18n="mock.rig.addFx" data-i18n-dynamic="true">${addFx}</span>
        </div>
      </div>
    </div>

    <div class="gmr-rail-section gmr-rail-bottom">
      <div class="gmr-rail-head gm-desktop-only">
        <span class="gmr-rail-label" data-i18n="mock.rig.bottomRail" data-i18n-dynamic="true">${bottomRail}</span>
        <span class="gmr-rail-flow">GUITAR IN → DYNAMICS / DRIVE → AMP INPUT</span>
      </div>
      <div class="gmr-rail-track">
        <!-- Ibanez Tube Screamer TS808 (clickable bypass toggle) -->
        <button type="button" class="gmr-pedal gmr-pedal-ts808 gmr-mob-pedal" data-rig-pedal aria-pressed="true" title="Toggle Tube Screamer TS808 bypass">
          <div class="gmr-ts-face">
            <span class="gmr-led-on" data-rig-led></span>
            <div class="gmr-knob-tri">
              <span class="gmr-stomp-knob gmr-knob-dark" style="--deg:-48deg"></span>
              <span class="gmr-stomp-knob gmr-knob-dark" style="--deg:34deg"></span>
              <span class="gmr-stomp-knob gmr-knob-dark" style="--deg:24deg"></span>
            </div>
          </div>
          <div class="gmr-pedal-plate">
            <span class="gmr-pedal-brand">IBANEZ</span>
            <span class="gmr-pedal-title">TUBE SCREAMER</span>
            <span class="gmr-pedal-code">TS808</span>
          </div>
          <span class="gmr-ts-switch"></span>
        </button>

        <span class="gmr-arrow gm-mobile-only gmr-mob-arrow1">→</span>

        <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
          <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
          <span data-i18n="mock.rig.addPedal" data-i18n-dynamic="true">${addPedal}</span>
        </div>
      </div>
    </div>
  `;
}

function renderBassHardwareHtml(): string {
  const topRail = resolveMockText(
    'mock.rig.topRail',
    'TOP RAIL · AMP HEAD, SPEAKER CABINET & FX LOOP (POST)',
  );
  const bottomRail = resolveMockText(
    'mock.rig.bottomRail',
    'BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)',
  );
  const addFx = resolveMockText('mock.rig.addFx', 'Add FX');
  const addPedal = resolveMockText('mock.rig.addPedal', 'Add Pedal');

  return `
    <div class="gmr-rail-section gmr-rail-top">
      <div class="gmr-rail-head gm-desktop-only">
        <span class="gmr-rail-label" data-i18n="mock.rig.topRail" data-i18n-dynamic="true">${topRail}</span>
        <span class="gmr-rail-flow">AMP HEAD → SPEAKER CAB → POST FX → STEREO OUT</span>
      </div>
      <div class="gmr-rail-track">
        <!-- Roland JC-120 Jazz Chorus Clean Bass Head -->
        <div class="gmr-amp-head gmr-amp-jc120 gmr-selected gmr-static-hw gmr-mob-amp">
          <span class="gmr-amp-handle"></span>
          <div class="gmr-amp-grille gmr-amp-grille-jc">
            <span class="gmr-amp-brand">Roland</span>
            <span class="gmr-amp-model">JC-120 JAZZ CHORUS</span>
          </div>
          <div class="gmr-amp-faceplate gmr-amp-faceplate-silver">
            <span class="gmr-amp-jack"></span>
            <div class="gmr-amp-knobs">
              <span class="gmr-amp-knob" style="--deg:-16deg"></span>
              <span class="gmr-amp-knob" style="--deg:8deg"></span>
              <span class="gmr-amp-knob" style="--deg:24deg"></span>
              <span class="gmr-amp-knob" style="--deg:-6deg"></span>
              <span class="gmr-amp-knob" style="--deg:12deg"></span>
            </div>
            <div class="gmr-amp-power">
              <span class="gmr-amp-jewel gmr-amp-jewel-blue"></span>
              <span class="gmr-amp-on">ON</span>
            </div>
          </div>
        </div>

        <span class="gmr-arrow gmr-mob-arrow2">→</span>

        <!-- Eminence 2x12 Open-Back Bass Cabinet -->
        <div class="gmr-cab gmr-static-hw gmr-mob-cab">
          <div class="gmr-cab-cloth">
            <div class="gmr-cones-2">
              <span class="gmr-cone gmr-cone-lg"></span>
              <span class="gmr-cone gmr-cone-lg"></span>
            </div>
            <span class="gmr-cab-badge">EMINENCE</span>
          </div>
          <div class="gmr-cab-footer">
            <span>2×12 OPEN-BACK</span>
            <span class="gmr-cab-ir-pill">IR ON</span>
          </div>
        </div>

        <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
          <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
          <span data-i18n="mock.rig.addFx" data-i18n-dynamic="true">${addFx}</span>
        </div>
      </div>
    </div>

    <div class="gmr-rail-section gmr-rail-bottom">
      <div class="gmr-rail-head gm-desktop-only">
        <span class="gmr-rail-label" data-i18n="mock.rig.bottomRail" data-i18n-dynamic="true">${bottomRail}</span>
        <span class="gmr-rail-flow">BASS IN (20 Hz HPF) → DYNAMICS / EQ → AMP INPUT</span>
      </div>
      <div class="gmr-rail-track">
        <!-- Red Optical Bass Compressor -->
        <button type="button" class="gmr-pedal gmr-pedal-comp gmr-mob-pedal" data-rig-pedal aria-pressed="true" title="Toggle Optical Bass Compressor bypass">
          <div class="gmr-ts-face">
            <span class="gmr-led-on" data-rig-led></span>
            <div class="gmr-knob-row2">
              <span class="gmr-stomp-knob gmr-knob-dark" style="--deg:-24deg"></span>
              <span class="gmr-stomp-knob gmr-knob-dark" style="--deg:32deg"></span>
            </div>
          </div>
          <div class="gmr-pedal-plate">
            <span class="gmr-pedal-brand">MXR</span>
            <span class="gmr-pedal-title">DYNA COMP</span>
            <span class="gmr-pedal-code">BASS COMP</span>
          </div>
          <span class="gmr-ts-switch"></span>
        </button>

        <span class="gmr-arrow gm-mobile-only gmr-mob-arrow1">→</span>
        <span class="gmr-arrow gm-desktop-only">→</span>

        <!-- White 7-Band Bass Graphic EQ -->
        <button type="button" class="gmr-pedal gmr-pedal-eq gm-desktop-only" data-rig-pedal aria-pressed="true" title="Toggle 7-Band Bass EQ bypass">
          <div class="gmr-boss-bay">
            <span class="gmr-boss-check">CHECK</span>
            <div class="gmr-eq-bars" aria-hidden="true">
              <span style="--lvl:68%"></span>
              <span style="--lvl:58%"></span>
              <span style="--lvl:42%"></span>
              <span style="--lvl:54%"></span>
              <span style="--lvl:64%"></span>
              <span style="--lvl:72%"></span>
              <span style="--lvl:50%"></span>
            </div>
          </div>
          <div class="gmr-pedal-plate">
            <span class="gmr-pedal-brand">BOSS</span>
            <span class="gmr-pedal-title">7-Band EQ</span>
            <span class="gmr-pedal-code">GEB-7</span>
          </div>
          <div class="gmr-boss-pad" data-rig-pedal-state>ACTIVE</div>
        </button>

        <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
          <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
          <span data-i18n="mock.rig.addPedal" data-i18n-dynamic="true">${addPedal}</span>
        </div>
      </div>
    </div>
  `;
}

/**
 * Pixel-accurate NAM Rig preview supporting BOTH Guitar (`Modern Metal: 5150 III + Mesa`)
 * and Bass (`Classic P-Bass Clean: JC-120 NAM + Eminence 2×12`) with ZERO audio/NAM bytes on
 * initial page load. Keeps limited tasteful interactivity: `Audition Riff` (live lazy NAM audio),
 * stompbox bypass LED toggle, and pickup voice selector.
 */
export function mountRigFacadeMock(
  host: HTMLElement,
  onAuditionRiff: (host: HTMLElement) => void,
): RigFacadeController {
  let instrument: LandingInstrument = 'guitar';

  const wireRigInteractions = () => {
    const pedals = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-rig-pedal]'));
    pedals.forEach((pedal) => {
      pedal.addEventListener('click', () => {
        const nextActive = pedal.classList.toggle('gmr-bypassed') === false;
        pedal.setAttribute('aria-pressed', String(nextActive));
        const statePad = pedal.querySelector<HTMLElement>('[data-rig-pedal-state]');
        if (statePad) statePad.textContent = nextActive ? 'ACTIVE' : 'BYPASS';
        const led = pedal.querySelector<HTMLElement>('[data-rig-led]');
        if (led) led.classList.toggle('gmr-led-off', !nextActive);
      });
    });

    const pickupBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-rig-pickup]'));
    pickupBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        pickupBtns.forEach((candidate) => {
          const isActive = candidate === btn;
          candidate.classList.toggle('is-active', isActive);
          candidate.setAttribute('aria-pressed', String(isActive));
        });
      });
    });
  };

  const syncLocalizedText = () => {
    const isBass = instrument === 'bass';
    const presetName = isBass
      ? 'Classic P-Bass Clean (JC-120 NAM)'
      : resolveMockText('mock.rig.preset', 'Modern Metal (5150 III + Mesa)');
    const presetCountLabel = isBass
      ? resolveMockText('mock.rig.savedPresets', 'Saved Rig Preset (8)').replace('(8)', '(3)')
      : resolveMockText('mock.rig.savedPresets', 'Saved Rig Preset (8)');

    const presetCount = host.querySelector<HTMLElement>('[data-rig-preset-count]');
    const presetSelect = host.querySelector<HTMLElement>('[data-rig-preset-select]');
    const presetInput = host.querySelector<HTMLElement>('[data-rig-preset-input]');
    if (presetCount) presetCount.textContent = presetCountLabel;
    if (presetSelect) presetSelect.textContent = presetName;
    if (presetInput) presetInput.textContent = presetName;

    host.querySelectorAll<HTMLElement>('[data-i18n-dynamic="true"]').forEach((el) => {
      const key = el.dataset.i18n;
      if (key === 'mock.rig.topRail') {
        el.textContent = resolveMockText(
          'mock.rig.topRail',
          'TOP RAIL · AMP HEAD, SPEAKER CABINET & FX LOOP (POST)',
        );
      } else if (key === 'mock.rig.bottomRail') {
        el.textContent = resolveMockText(
          'mock.rig.bottomRail',
          'BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)',
        );
      } else if (key === 'mock.rig.addFx') {
        el.textContent = resolveMockText('mock.rig.addFx', 'Add FX');
      } else if (key === 'mock.rig.addPedal') {
        el.textContent = resolveMockText('mock.rig.addPedal', 'Add Pedal');
      }
    });
  };

  const applyInstrumentView = () => {
    const isBass = instrument === 'bass';
    const chainText = isBass
      ? 'Comp → 7-Band EQ → JC-120 NAM + Eminence 2×12'
      : 'TS808 → 5150 III NAM + Mesa 4×12';

    const chainEl = host.querySelector<HTMLElement>('[data-rig-chain-text]');
    const boardEl = host.querySelector<HTMLElement>('[data-rig-board-case]');
    const inspTitle = host.querySelector<HTMLElement>('[data-rig-insp-title]');
    const inspSub = host.querySelector<HTMLElement>('[data-rig-insp-sub]');
    const pickupGroup = host.querySelector<HTMLElement>('[data-rig-pickups]');

    if (chainEl) chainEl.textContent = chainText;
    if (boardEl) boardEl.innerHTML = isBass ? renderBassHardwareHtml() : renderGuitarHardwareHtml();
    if (inspTitle) {
      inspTitle.textContent = isBass
        ? 'Roland JC-120 · Bass Clean — Neural Amp Modeler'
        : 'EVH 5150 III · 100W — Neural Amp Modeler';
    }
    if (inspSub) {
      inspSub.textContent = isBass
        ? 'Dyna Comp → GEB-7 → JC-120 Clean (.nam) + Eminence 2×12 IR (20 Hz HPF)'
        : 'TS808 → EVH 5150 III Red (.nam) + Mesa 4×12 V30 IR';
    }
    if (pickupGroup) {
      const labels = isBass
        ? ['P-Bass Split', 'J-Bass Bridge', 'Active Soapbar']
        : ['Bridge HB', 'Neck HB', 'Single Coil'];
      pickupGroup.innerHTML = labels
        .map(
          (lbl, idx) =>
            `<button type="button" class="gms-seg-btn${idx === 0 ? ' is-active' : ''}" data-rig-pickup aria-pressed="${idx === 0}">${lbl}</button>`,
        )
        .join('');
    }
    syncLocalizedText();
    wireRigInteractions();
  };

  host.innerHTML = `
    <div class="gm-stage" data-rig-facade-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('rigs')}
        <div class="gm-workspace gmr-workspace">
          <!-- Header -->
          <header class="gmr-header">
            <div>
              <span class="gmr-kicker gm-desktop-only" data-i18n="mock.rig.kicker">Studio · Signal Chain, Stompboxes &amp; NAM Amp Rig</span>
              <div class="gmr-title" data-i18n="mock.rig.title">Rig Builder</div>
              <p class="gmr-subtitle gm-desktop-only" data-i18n="mock.rig.subtitle">
                Configure your iconic stompboxes, Neural Amp Modeler (NAM) captures, and Cabinet IRs.
              </p>
            </div>
            <div class="gmr-header-actions">
              <span class="gm-badge" data-rig-status data-i18n="mock.rig.namReady" data-i18n-dynamic="true">NAM Ready</span>
              <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled gm-desktop-only" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">music_note</span>
                <span data-i18n="mock.rig.auditionChord">Audition Chord</span>
              </span>
              <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-rig-play-riff>
                <span class="material-symbols-outlined" aria-hidden="true">electric_bolt</span>
                <span data-i18n="mock.rig.auditionRiff">Audition Riff</span>
              </button>
            </div>
          </header>

          <!-- Static Preset Bar -->
          <div class="gm-panel gmr-preset-bar gm-desktop-only">
            <div class="gmr-preset-fields">
              <div class="gmr-field-col">
                <span class="gmr-field-lbl" data-rig-preset-count data-i18n="mock.rig.savedPresets" data-i18n-dynamic="true">Saved Rig Preset (8)</span>
                <span class="gmr-fake-select gmr-static-field">
                  <span data-rig-preset-select data-i18n="mock.rig.preset" data-i18n-dynamic="true">Modern Metal (5150 III + Mesa)</span>
                  <span class="gmt-caret">▾</span>
                </span>
              </div>
              <div class="gmr-field-col gmr-field-grow">
                <span class="gmr-field-lbl" data-i18n="mock.rig.rigName">Rig Name</span>
                <span class="gmr-fake-input gmr-static-field" data-rig-preset-input data-i18n="mock.rig.preset" data-i18n-dynamic="true">Modern Metal (5150 III + Mesa)</span>
              </div>
            </div>
            <div class="gmr-preset-actions" aria-hidden="true">
              <span class="gm-ui-btn gm-ui-btn-primary gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">save</span>
                <span data-i18n="mock.rig.saveRig">Save Rig</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">content_copy</span>
                <span data-i18n="mock.rig.saveAsNew">Save as New</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-danger gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined" aria-hidden="true">delete</span>
                <span data-i18n="mock.rig.delete">Delete</span>
              </span>
            </div>
          </div>

          <!-- Signal Chain Readout -->
          <div class="gm-panel gmr-chain-strip">
            <span>
              <strong data-i18n="mock.rig.signalChain">Signal Chain</strong>:
              <span class="gm-mono" data-rig-chain-text>TS808 → 5150 III NAM + Mesa 4×12</span>
            </span>
          </div>

          <!-- Dark Anodized Dual-Rail Pedalboard Case -->
          <div class="gmr-board-case" data-rig-board-case>
            ${renderGuitarHardwareHtml()}
          </div>

          <!-- Bottom Inspector Strip (with clickable pickup voicing pills) -->
          <div class="gm-panel gmr-inspector-preview gm-desktop-only">
            <div class="gmr-insp-left">
              <span class="gmr-insp-swatch"></span>
              <div>
                <div class="gmr-insp-title" data-rig-insp-title>EVH 5150 III · 100W — Neural Amp Modeler</div>
                <div class="gmr-insp-sub" data-rig-insp-sub>TS808 → EVH 5150 III Red (.nam) + Mesa 4×12 V30 IR</div>
              </div>
            </div>
            <div class="gms-seg-group" data-rig-pickups role="group" aria-label="Pickup voicing">
              <button type="button" class="gms-seg-btn is-active" data-rig-pickup aria-pressed="true">Bridge HB</button>
              <button type="button" class="gms-seg-btn" data-rig-pickup aria-pressed="false">Neck HB</button>
              <button type="button" class="gms-seg-btn" data-rig-pickup aria-pressed="false">Single Coil</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-rig-facade-stage]')!;
  attachProportionalStage(host, stage, 1140);
  syncLocalizedText();
  wireRigInteractions();
  subscribeMockLocale(() => syncLocalizedText());

  const riffBtn = host.querySelector<HTMLButtonElement>('[data-rig-play-riff]');
  riffBtn?.addEventListener('click', () => {
    onAuditionRiff(host);
  });

  return {
    setInstrument(next: LandingInstrument) {
      if (instrument === next) return;
      instrument = next;
      applyInstrumentView();
    },
  };
}
