import { attachProportionalStage, renderAppSidebarHtml } from './landingMockShell';

export type RigUpgradeAction = 'riff' | 'chord' | undefined;

/**
 * Zero-JS-audio, pixel-identical static mirror of the real Rig Builder (`rig-dark.webp`).
 * Renders immediately with ZERO React / NAM WASM / .nam / .wav downloads.
 * Clicking Audition Riff, Audition Chord, any pedal/amp, or switching to the Hero Rigs tab
 * dynamically imports `landingRigPlayer.tsx` on demand and upgrades into the live playable NAM rig!
 */
export function mountRigFacadeMock(
  host: HTMLElement,
  onUpgradeToLive: (host: HTMLElement, action?: 'riff' | 'chord') => void,
): void {
  host.innerHTML = `
    <div class="gm-stage" data-rig-facade-stage>
      <div class="gm-shell">
        ${renderAppSidebarHtml('rigs')}
        <div class="gm-workspace gmr-workspace">
          <!-- Header (matches rig-dark.webp) -->
          <header class="gmr-header">
            <div>
              <span class="gmr-kicker" data-i18n="mock.rig.kicker">Studio · Signal Chain, Stompboxes &amp; NAM Amp Rig</span>
              <h3 class="gmr-title" data-i18n="mock.rig.title">Rig Builder</h3>
              <p class="gmr-subtitle" data-i18n="mock.rig.subtitle">
                Configure your iconic stompboxes, Neural Amp Modeler (NAM) captures, and Cabinet IRs.
              </p>
            </div>
            <div class="gmr-header-actions">
              <span class="gm-badge" data-rig-status data-i18n="mock.rig.namReady">NAM Ready</span>
              <button type="button" class="gm-ui-btn" data-rig-activate="chord">
                <span class="material-symbols-outlined" aria-hidden="true">music_note</span>
                <span data-i18n="mock.rig.auditionChord">Audition Chord</span>
              </button>
              <button type="button" class="gm-ui-btn gm-ui-btn-primary" data-rig-activate="riff">
                <span class="material-symbols-outlined" aria-hidden="true">electric_bolt</span>
                <span data-i18n="mock.rig.auditionRiff">Audition Riff</span>
              </button>
            </div>
          </header>

          <!-- Preset Bar -->
          <div class="gm-panel gmr-preset-bar">
            <div class="gmr-preset-fields">
              <div class="gmr-field-col">
                <span class="gmr-field-lbl" data-i18n="mock.rig.savedPresets">Saved Rig Preset (8)</span>
                <button type="button" class="gmr-fake-select" data-rig-activate>
                  <span data-i18n="mock.rig.preset">Modern Metal (5150 III + Mesa)</span>
                  <span class="gmt-caret">▾</span>
                </button>
              </div>
              <div class="gmr-field-col gmr-field-grow">
                <span class="gmr-field-lbl" data-i18n="mock.rig.rigName">Rig Name</span>
                <span class="gmr-fake-input" data-i18n="mock.rig.preset">Modern Metal (5150 III + Mesa)</span>
              </div>
            </div>
            <div class="gmr-preset-actions">
              <span class="gm-ui-btn gm-ui-btn-primary gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">save</span>
                <span data-i18n="mock.rig.saveRig">Save Rig</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">content_copy</span>
                <span data-i18n="mock.rig.saveAsNew">Save as New</span>
              </span>
              <span class="gm-ui-btn gm-ui-btn-danger gm-ui-btn-static">
                <span class="material-symbols-outlined" aria-hidden="true">delete</span>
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
            <span class="gmr-chain-hint gm-mono" data-i18n="mock.rig.bypassHint">
              Click Audition Riff or any pedal to play live NAM audio
            </span>
          </div>

          <!-- Dark Anodized Dual-Rail Pedalboard Case (exact hardware geometry of rig-dark.webp) -->
          <div class="gmr-board-case">
            <!-- Top Rail -->
            <div class="gmr-rail-section">
              <div class="gmr-rail-head">
                <span class="gmr-rail-label" data-i18n="mock.rig.topRail">TOP RAIL · AMP HEAD, SPEAKER CABINET &amp; FX LOOP (POST)</span>
                <span class="gmr-rail-flow">AMP HEAD → SPEAKER CAB → POST FX → STEREO OUT</span>
              </div>
              <div class="gmr-rail-track">
                <!-- EVH 5150 III 100W Amp Head -->
                <button type="button" class="gmr-amp-head gmr-selected" data-rig-activate aria-label="EVH 5150 III 100W NAM Amp Head">
                  <span class="gmr-amp-handle" aria-hidden="true"></span>
                  <div class="gmr-amp-grille">
                    <span class="gmr-amp-brand">EVH</span>
                    <span class="gmr-amp-model">5150 III · 100W</span>
                  </div>
                  <div class="gmr-amp-faceplate">
                    <span class="gmr-amp-jack" aria-hidden="true"></span>
                    <div class="gmr-amp-knobs" aria-hidden="true">
                      <span class="gmr-amp-knob" style="--deg:-12deg"></span>
                      <span class="gmr-amp-knob" style="--deg:18deg"></span>
                      <span class="gmr-amp-knob" style="--deg:0deg"></span>
                      <span class="gmr-amp-knob" style="--deg:28deg"></span>
                      <span class="gmr-amp-knob" style="--deg:10deg"></span>
                    </div>
                    <div class="gmr-amp-power">
                      <span class="gmr-amp-jewel" aria-hidden="true"></span>
                      <span class="gmr-amp-on">ON</span>
                    </div>
                  </div>
                </button>

                <span class="gmr-arrow" aria-hidden="true">→</span>

                <!-- MESA 4x12 Rectifier Speaker Cabinet -->
                <button type="button" class="gmr-cab" data-rig-activate aria-label="Mesa 4x12 Rectifier Cabinet IR">
                  <div class="gmr-cab-cloth">
                    <div class="gmr-cones-4" aria-hidden="true">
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
                </button>

                <span class="gmr-arrow" aria-hidden="true">→</span>

                <!-- Fender '63 Reverb FRV-1 (Boss chassis, bypassed by default like rig-dark.webp) -->
                <button type="button" class="gmr-pedal gmr-pedal-frv gmr-bypassed" data-rig-activate aria-label="Fender '63 Reverb FRV-1">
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
                </button>

                <!-- + Add FX slot -->
                <button type="button" class="gmr-add-slot" data-rig-activate>
                  <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
                  <span data-i18n="mock.rig.addFx">Add FX</span>
                </button>
              </div>
            </div>

            <!-- Bottom Rail -->
            <div class="gmr-rail-section">
              <div class="gmr-rail-head">
                <span class="gmr-rail-label" data-i18n="mock.rig.bottomRail">BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)</span>
                <span class="gmr-rail-flow">GUITAR IN → DYNAMICS / DRIVE → AMP INPUT</span>
              </div>
              <div class="gmr-rail-track">
                <!-- Ibanez Tube Screamer TS808 -->
                <button type="button" class="gmr-pedal gmr-pedal-ts808" data-rig-activate aria-label="Ibanez Tube Screamer TS808">
                  <div class="gmr-ts-face">
                    <span class="gmr-led-on" aria-hidden="true"></span>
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
                  <span class="gmr-ts-switch" aria-hidden="true"></span>
                </button>

                <!-- + Add Pedal slot -->
                <button type="button" class="gmr-add-slot" data-rig-activate>
                  <span class="material-symbols-outlined" aria-hidden="true">add_circle_outline</span>
                  <span data-i18n="mock.rig.addPedal">Add Pedal</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Bottom Inspector Strip Preview (matches rig-dark.webp) -->
          <div class="gm-panel gmr-inspector-preview">
            <div class="gmr-insp-left">
              <span class="gmr-insp-swatch" aria-hidden="true"></span>
              <div>
                <div class="gmr-insp-title">EVH 5150 III · 100W — Neural Amp Modeler</div>
                <div class="gmr-insp-sub" data-i18n="mock.rig.bypassHint">
                  Click Audition Riff or any pedal to play live NAM audio
                </div>
              </div>
            </div>
            <div class="gms-seg-group" aria-hidden="true">
              <span class="gms-seg-btn is-active">Bridge HB</span>
              <span class="gms-seg-btn">Neck HB</span>
              <span class="gms-seg-btn">Single Coil</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const stage = host.querySelector<HTMLElement>('[data-rig-facade-stage]')!;
  const detachStage = attachProportionalStage(host, stage, 1140);

  let upgraded = false;
  host.querySelectorAll<HTMLElement>('[data-rig-activate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (upgraded) return;
      upgraded = true;
      const actionAttr = btn.dataset.rigActivate;
      const action =
        actionAttr === 'riff' || actionAttr === 'chord' ? actionAttr : undefined;
      const statusBadge = host.querySelector<HTMLElement>('[data-rig-status]');
      if (statusBadge) {
        statusBadge.textContent = 'Loading NAM…';
      }
      detachStage();
      onUpgradeToLive(host, action);
    });
  });
}
