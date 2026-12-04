import { attachProportionalStage, renderAppSidebarHtml } from './landingMockShell';

/**
 * Pixel-accurate, non-configurable high-gain distortion NAM Rig preview (`Modern Metal: 5150 III + Mesa`).
 * Renders identically in BOTH Hero Tab 3 and Feature 03 with ZERO audio/NAM bytes on initial page load.
 * Only the `Audition Riff` button is active; clicking it (or opening the Hero Neural Amp Rigs tab)
 * lazily downloads `landingRigAudio.ts` + NAM WASM + `.nam` + `.wav` IR strictly on demand.
 */
export function mountRigFacadeMock(
  host: HTMLElement,
  onAuditionRiff: (host: HTMLElement) => void,
): void {
  host.innerHTML = `
    <div class="gm-stage" data-rig-facade-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('rigs')}
        <div class="gm-workspace gmr-workspace">
          <!-- Header -->
          <header class="gmr-header">
            <div>
              <span class="gmr-kicker gm-desktop-only" data-i18n="mock.rig.kicker">Studio · Signal Chain, Stompboxes &amp; NAM Amp Rig</span>
              <h3 class="gmr-title" data-i18n="mock.rig.title">Rig Builder</h3>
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
                <span class="gmr-field-lbl" data-i18n="mock.rig.savedPresets">Saved Rig Preset (8)</span>
                <span class="gmr-fake-select gmr-static-field">
                  <span data-i18n="mock.rig.preset">Modern Metal (5150 III + Mesa)</span>
                  <span class="gmt-caret">▾</span>
                </span>
              </div>
              <div class="gmr-field-col gmr-field-grow">
                <span class="gmr-field-lbl" data-i18n="mock.rig.rigName">Rig Name</span>
                <span class="gmr-fake-input gmr-static-field" data-i18n="mock.rig.preset">Modern Metal (5150 III + Mesa)</span>
              </div>
            </div>
            <div class="gmr-preset-actions" aria-hidden="true">
              <span class="gm-ui-btn gm-ui-btn-primary gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined">save</span>
                <span data-i18n="mock.rig.saveRig">Save Rig</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined">content_copy</span>
                <span data-i18n="mock.rig.saveAsNew">Save as New</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-danger gm-ui-btn-static gm-ui-btn-disabled" aria-disabled="true">
                <span class="material-symbols-outlined">delete</span>
                <span data-i18n="mock.rig.delete">Delete</span>
              </span>
            </div>
          </div>

          <!-- Signal Chain Readout -->
          <div class="gm-panel gmr-chain-strip">
            <span>
              <strong data-i18n="mock.rig.signalChain">Signal Chain</strong>:
              <span class="gm-mono">TS808 → 5150 III NAM + Mesa 4×12</span>
            </span>
          </div>

          <!-- Dark Anodized Dual-Rail Pedalboard Case (non-configurable distortion rig) -->
          <div class="gmr-board-case" aria-hidden="true">
            <div class="gmr-rail-section gmr-rail-top">
              <div class="gmr-rail-head gm-desktop-only">
                <span class="gmr-rail-label" data-i18n="mock.rig.topRail">TOP RAIL · AMP HEAD, SPEAKER CABINET &amp; FX LOOP (POST)</span>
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

                <!-- Fender '63 Reverb FRV-1 (bypassed for tight dry metal chug) -->
                <div class="gmr-pedal gmr-pedal-frv gmr-bypassed gmr-static-hw gm-desktop-only">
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
                  <div class="gmr-boss-pad">BYPASS</div>
                </div>

                <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
                  <span class="material-symbols-outlined">add_circle_outline</span>
                  <span data-i18n="mock.rig.addFx">Add FX</span>
                </div>
              </div>
            </div>

            <div class="gmr-rail-section gmr-rail-bottom">
              <div class="gmr-rail-head gm-desktop-only">
                <span class="gmr-rail-label" data-i18n="mock.rig.bottomRail">BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)</span>
                <span class="gmr-rail-flow">GUITAR IN → DYNAMICS / DRIVE → AMP INPUT</span>
              </div>
              <div class="gmr-rail-track">
                <!-- Ibanez Tube Screamer TS808 -->
                <div class="gmr-pedal gmr-pedal-ts808 gmr-static-hw gmr-mob-pedal">
                  <div class="gmr-ts-face">
                    <span class="gmr-led-on"></span>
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
                </div>

                <span class="gmr-arrow gm-mobile-only gmr-mob-arrow1">→</span>

                <div class="gmr-add-slot gmr-static-hw gm-desktop-only">
                  <span class="material-symbols-outlined">add_circle_outline</span>
                  <span data-i18n="mock.rig.addPedal">Add Pedal</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Static Bottom Inspector Strip -->
          <div class="gm-panel gmr-inspector-preview gm-desktop-only" aria-hidden="true">
            <div class="gmr-insp-left">
              <span class="gmr-insp-swatch"></span>
              <div>
                <div class="gmr-insp-title">EVH 5150 III · 100W — Neural Amp Modeler</div>
                <div class="gmr-insp-sub">TS808 → EVH 5150 III Red (.nam) + Mesa 4×12 V30 IR</div>
              </div>
            </div>
            <div class="gms-seg-group">
              <span class="gms-seg-btn gms-seg-static is-active">Bridge HB</span>
              <span class="gms-seg-btn gms-seg-static">Neck HB</span>
              <span class="gms-seg-btn gms-seg-static">Single Coil</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-rig-facade-stage]')!;
  attachProportionalStage(host, stage, 1140);

  const riffBtn = host.querySelector<HTMLButtonElement>('[data-rig-play-riff]');
  riffBtn?.addEventListener('click', () => {
    onAuditionRiff(host);
  });
}
