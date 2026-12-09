interface FrontierPoint {
  readonly drill: string;
  readonly bpm: number;
  readonly accuracy: number;
  readonly offset: string;
  readonly x: number;
  readonly y: number;
  readonly kind: 'old' | 'ok' | 'peak' | 'bad';
}

const FRONTIER_POINTS: readonly FrontierPoint[] = [
  { drill: 'Gallop 16ths', bpm: 84, accuracy: 76, offset: '-14ms ±21ms', x: 94, y: 72, kind: 'old' },
  { drill: 'Gallop 16ths', bpm: 96, accuracy: 81, offset: '-11ms ±18ms', x: 142, y: 58, kind: 'old' },
  { drill: 'Gallop 16ths', bpm: 104, accuracy: 90, offset: '-9ms ±15ms', x: 174, y: 34, kind: 'ok' },
  { drill: 'Alternate 16ths', bpm: 112, accuracy: 83, offset: '-10ms ±16ms', x: 214, y: 52, kind: 'old' },
  { drill: 'Gallop 16ths', bpm: 120, accuracy: 92, offset: '-7ms ±14ms', x: 248, y: 30, kind: 'ok' },
  { drill: 'Legato Runs', bpm: 126, accuracy: 88, offset: '-8ms ±15ms', x: 278, y: 38, kind: 'ok' },
  { drill: 'Gallop 16ths', bpm: 136, accuracy: 93, offset: '-6ms ±14ms', x: 330, y: 28, kind: 'ok' },
  { drill: 'Gallop 16ths', bpm: 144, accuracy: 92, offset: '-5ms ±13ms', x: 382, y: 30, kind: 'ok' },
  { drill: 'Gallop 16ths', bpm: 148, accuracy: 94, offset: '-6ms ±14ms', x: 414, y: 24, kind: 'peak' },
  { drill: 'Gallop 16ths', bpm: 162, accuracy: 72, offset: '+19ms ±27ms', x: 484, y: 78, kind: 'bad' },
];

/**
 * Interactive, native-themed Speed-vs-Accuracy Frontier + Skill Balance preview
 * for the landing page's Practice Analytics spotlight card. Mounts its SVG and `[data-i18n]`
 * shell ONCE and updates dot selection & telemetry values in place so keyboard focus
 * and non-English translations are preserved on every interaction.
 */
export function mountAnalyticsMock(host: HTMLElement): void {
  let selectedIdx = 8;

  const dotsHtml = FRONTIER_POINTS.map((p, idx) => {
    const cls =
      p.kind === 'bad'
        ? 'gma-dot-bad'
        : p.kind === 'old'
          ? 'gma-dot-old'
          : p.kind === 'peak'
            ? 'gma-dot-peak'
            : 'gma-dot-ok';
    return `
      <g
        class="gma-dot-hit"
        data-frontier-idx="${idx}"
        role="button"
        tabindex="0"
        aria-label="${p.drill} at ${p.bpm} BPM, ${p.accuracy}% accuracy, timing offset ${p.offset}"
        aria-pressed="false"
      >
        <circle cx="${p.x}" cy="${p.y}" r="5" class="${cls}" data-frontier-dot />
        <circle cx="${p.x}" cy="${p.y}" r="14" fill="transparent" />
      </g>
    `;
  }).join('');

  host.innerHTML = `
    <div class="gma-canvas">
      <div class="gma-head">
        <div>
          <div class="gma-title" data-i18n="mock.analytics.frontierTitle">Speed vs. Accuracy Frontier</div>
          <div class="gma-sub" data-i18n="mock.analytics.frontierSub">Click any session to inspect BPM ceiling &amp; timing drift</div>
        </div>
        <div class="gma-badges">
          <span class="gma-badge gma-badge-ok" data-i18n="mock.analytics.cleanCeiling">Clean ceiling: 148 BPM</span>
          <span class="gma-badge gma-badge-warn" data-i18n="mock.analytics.breakdown">Breakdown: 162 BPM</span>
        </div>
      </div>

      <div class="gma-chart">
        <svg viewBox="0 0 540 166" class="gma-svg" role="group" aria-label="Speed vs. Accuracy Frontier scatter chart">
          <rect x="44" y="14" width="484" height="32" class="gma-cleanzone" />
          <line x1="44" y1="14" x2="528" y2="14" class="gma-grid" />
          <line x1="44" y1="46" x2="528" y2="46" class="gma-cleanline" stroke-dasharray="4 4" />
          <line x1="44" y1="80" x2="528" y2="80" class="gma-grid" />
          <line x1="44" y1="114" x2="528" y2="114" class="gma-grid" />
          <line x1="44" y1="146" x2="528" y2="146" class="gma-grid" />
          <text x="36" y="18" text-anchor="end" class="gma-axis">100%</text>
          <text x="36" y="50" text-anchor="end" class="gma-axis">85%</text>
          <text x="36" y="84" text-anchor="end" class="gma-axis">75%</text>
          <text x="36" y="118" text-anchor="end" class="gma-axis">50%</text>
          <text x="36" y="150" text-anchor="end" class="gma-axis">25%</text>
          <line x1="414" y1="14" x2="414" y2="146" class="gma-ok-v" stroke-dasharray="4 4" />
          <line x1="484" y1="14" x2="484" y2="146" class="gma-bad-v" stroke-dasharray="4 4" />
          ${dotsHtml}
          <text x="72" y="162" class="gma-axis">80 BPM</text>
          <text x="200" y="162" class="gma-axis">112 BPM</text>
          <text x="312" y="162" class="gma-axis">136 BPM</text>
          <text x="414" y="162" text-anchor="middle" class="gma-axis-hi">148 BPM</text>
          <text x="484" y="162" text-anchor="middle" class="gma-axis">162</text>
        </svg>
      </div>

      <div class="gma-footer">
        <div class="gma-stat">
          <span class="gma-k" data-i18n="mock.analytics.selected">Selected</span>
          <span class="gma-v" data-gma-selected></span>
        </div>
        <div class="gma-stat">
          <span class="gma-k" data-i18n="mock.analytics.tempoAcc">Tempo · Acc</span>
          <span class="gma-v" data-gma-tempo></span>
        </div>
        <div class="gma-stat">
          <span class="gma-k" data-i18n="mock.analytics.timing">Timing</span>
          <span class="gma-v" data-gma-timing></span>
        </div>
        <div class="gma-stat">
          <span class="gma-k" data-i18n="mock.analytics.skillRadar">Skill Radar</span>
          <span class="gma-v gma-v-accent">86 / 100</span>
        </div>
      </div>
    </div>
  `;

  const dotGroups = Array.from(host.querySelectorAll<SVGGElement>('[data-frontier-idx]'));
  const selectedEl = host.querySelector<HTMLElement>('[data-gma-selected]')!;
  const tempoEl = host.querySelector<HTMLElement>('[data-gma-tempo]')!;
  const timingEl = host.querySelector<HTMLElement>('[data-gma-timing]')!;

  const syncSelection = (): void => {
    const pt = FRONTIER_POINTS[selectedIdx] ?? FRONTIER_POINTS[8]!;
    dotGroups.forEach((group) => {
      const isSelected = Number(group.dataset.frontierIdx) === selectedIdx;
      group.classList.toggle('is-selected', isSelected);
      group.setAttribute('aria-pressed', String(isSelected));
      const dot = group.querySelector<SVGCircleElement>('[data-frontier-dot]');
      if (dot) dot.setAttribute('r', isSelected ? '7.5' : '5');
    });

    selectedEl.textContent = pt.drill;
    tempoEl.textContent = `${pt.bpm} BPM · ${pt.accuracy}%`;
    tempoEl.classList.toggle('gma-v-ok', pt.accuracy >= 85);
    tempoEl.classList.toggle('gma-v-bad', pt.accuracy < 85);
    timingEl.textContent = pt.offset;
  };

  const selectFromTarget = (el: Element | null): void => {
    const hit = el?.closest<SVGGElement>('[data-frontier-idx]');
    if (!hit) return;
    const idx = Number(hit.dataset.frontierIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= FRONTIER_POINTS.length) return;
    selectedIdx = idx;
    syncSelection();
  };

  host.addEventListener('click', (e) => selectFromTarget(e.target as Element | null));
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const hit = (e.target as Element | null)?.closest<SVGGElement>('[data-frontier-idx]');
      if (!hit) return;
      e.preventDefault();
      selectFromTarget(hit);
    }
  });

  syncSelection();
}
