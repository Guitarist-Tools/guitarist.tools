/**
 * Interactive playable fretboard and SVG diagram builders for /guitar/ and /bass/.
 * Uses semantic --fretboard-* CSS custom properties for Light/Dark and forced-colors parity.
 */

export type BassStringCount = 4 | 5 | 6;

export interface NeckTuning {
  readonly labels: readonly string[];
  readonly openMidis: readonly number[];
  readonly tuningBadge: string;
}

export const GUITAR_TUNING: NeckTuning = {
  labels: ['e', 'B', 'G', 'D', 'A', 'E'],
  openMidis: [64, 59, 55, 50, 45, 40],
  tuningBadge: 'Standard E A D G B e',
};

export const BASS_TUNINGS: Readonly<Record<BassStringCount, NeckTuning>> = {
  4: {
    labels: ['G', 'D', 'A', 'E'],
    openMidis: [43, 38, 33, 28],
    tuningBadge: '4-String · E A D G (41.2 Hz)',
  },
  5: {
    labels: ['G', 'D', 'A', 'E', 'B'],
    openMidis: [43, 38, 33, 28, 23],
    tuningBadge: '5-String · B E A D G (30.9 Hz Low B)',
  },
  6: {
    labels: ['C', 'G', 'D', 'A', 'E', 'B'],
    openMidis: [48, 43, 38, 33, 28, 23],
    tuningBadge: '6-String · B E A D G C (30.9 Hz Low B)',
  },
};

export interface FretDot {
  readonly s: number; // 0 = highest-pitched top string
  readonly f: number; // 1..frets
  readonly label: string;
  readonly kind: 'root' | 'guide' | 'note' | 'done';
}

export interface PlayableNeckOptions {
  readonly tuning: NeckTuning;
  readonly frets: number;
  readonly isBass: boolean;
  readonly boxFrets?: readonly [number, number];
  readonly highlightDots?: readonly FretDot[];
  readonly regionLabel?: string;
  readonly formatCellAria?: (
    visibleText: string,
    strLabel: string,
    fret: number,
    note: string,
  ) => string;
  readonly onPluck: (midi: number, noteName: string, stringLabel: string, fret: number) => void;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

/** Build an accessible, touch-safe interactive fretboard (DOM buttons for >=44px mobile targets). */
export function renderPlayableNeck(container: HTMLElement, options: PlayableNeckOptions): void {
  const {
    tuning,
    frets,
    isBass,
    boxFrets,
    highlightDots = [],
    regionLabel,
    formatCellAria,
    onPluck,
  } = options;
  const dotMap = new Map<string, FretDot>();
  for (const d of highlightDots) {
    dotMap.set(`${d.s}:${d.f}`, d);
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'ex-neck-scroll';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute(
    'aria-label',
    regionLabel ?? `${isBass ? 'Bass' : 'Guitar'} interactive playable fretboard (${tuning.tuningBadge})`,
  );

  const grid = document.createElement('div');
  grid.className = `ex-neck-grid ${isBass ? 'is-bass' : 'is-guitar'}`;
  grid.style.setProperty('--ex-frets', String(frets));

  for (let s = 0; s < tuning.labels.length; s++) {
    const row = document.createElement('div');
    row.className = 'ex-neck-row';
    const strLabel = tuning.labels[s] ?? '';
    const openMidi = tuning.openMidis[s] ?? 40;

    const labelEl = document.createElement('span');
    labelEl.className = 'ex-neck-string-label';
    labelEl.textContent = strLabel;
    row.appendChild(labelEl);

    for (let f = 1; f <= frets; f++) {
      const midi = openMidi + f;
      const note = midiToNoteName(midi);
      const dot = dotMap.get(`${s}:${f}`);
      const inBox = Boolean(boxFrets && f >= boxFrets[0] && f <= boxFrets[1]);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ex-fret-cell${inBox ? ' is-in-box' : ''}`;
      const visibleText = dot ? dot.label : note.replace(/\d+$/, '');
      btn.setAttribute(
        'aria-label',
        formatCellAria
          ? formatCellAria(visibleText, strLabel, f, note)
          : `${visibleText} — Pluck ${strLabel} string fret ${f} (${note})`,
      );

      const marker = document.createElement('span');
      marker.className = dot ? `ex-fret-dot is-${dot.kind}` : 'ex-fret-dot is-hover';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = visibleText;
      btn.appendChild(marker);

      btn.addEventListener('click', () => {
        btn.classList.add('is-plucked');
        window.setTimeout(() => btn.classList.remove('is-plucked'), 220);
        onPluck(midi, note, strLabel, f);
      });

      row.appendChild(btn);
    }
    grid.appendChild(row);
  }

  // Fret number ruler
  const ruler = document.createElement('div');
  ruler.className = 'ex-neck-ruler';
  const spacer = document.createElement('span');
  spacer.setAttribute('aria-hidden', 'true');
  ruler.appendChild(spacer);
  for (let f = 1; f <= frets; f++) {
    const num = document.createElement('span');
    num.textContent = [1, 3, 5, 7, 9, 12].includes(f) ? String(f) : '';
    ruler.appendChild(num);
  }
  grid.appendChild(ruler);

  wrapper.appendChild(grid);
  container.replaceChildren(wrapper);
}

function escapeSvgText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** Lightweight SVG fretboard diagram for static/reactive drill cards (3NPS, Horizontal, Berklee). */
export function buildDiagramSvg(opts: {
  readonly tuning: NeckTuning;
  readonly frets: number;
  readonly boxFrets?: readonly [number, number];
  readonly dots: readonly FretDot[];
  readonly accentVar: string;
  readonly ariaLabel: string;
}): string {
  const { tuning, frets, boxFrets, dots, accentVar, ariaLabel } = opts;
  const strings = tuning.labels.length;
  const w = 440;
  const h = strings >= 6 ? 104 : strings === 5 ? 94 : 84;
  const padL = 24;
  const padR = 10;
  const padT = 13;
  const padB = 18;
  const boardW = w - padL - padR;
  const boardH = h - padT - padB;
  const fretW = boardW / frets;
  const strGap = boardH / (strings - 1);
  const dotR = Math.min(7.2, Math.max(4.6, strGap * 0.44));
  const fontSz = dotR < 5.6 ? 6.4 : 7.5;

  const parts: string[] = [
    `<svg class="ex-diagram-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeSvgText(ariaLabel)}">`,
  ];

  if (boxFrets) {
    const bx = padL + (boxFrets[0] - 1) * fretW + 1.5;
    const bw = (boxFrets[1] - boxFrets[0] + 1) * fretW - 3;
    parts.push(
      `<rect x="${bx.toFixed(1)}" y="${padT - 6}" width="${bw.toFixed(1)}" height="${boardH + 12}" rx="5" fill="${accentVar}" fill-opacity="0.14" stroke="${accentVar}" stroke-opacity="0.6" stroke-width="1.2"/>`,
    );
  }

  parts.push(
    `<line x1="${padL}" y1="${padT - 3}" x2="${padL}" y2="${padT + boardH + 3}" stroke="var(--fretboard-nut)" stroke-width="2.8"/>`,
  );

  for (let f = 1; f <= frets; f++) {
    const x = padL + f * fretW;
    parts.push(
      `<line x1="${x.toFixed(1)}" y1="${padT - 2}" x2="${x.toFixed(1)}" y2="${padT + boardH + 2}" stroke="var(--fretboard-wire)" stroke-width="1"/>`,
    );
    if ([3, 5, 7, 9, 12].includes(f)) {
      const cx = x - fretW / 2;
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${h - 4}" text-anchor="middle" fill="var(--text-muted)" font-family="JetBrains Mono,monospace" font-size="8">${f}</text>`,
      );
    }
  }

  for (let s = 0; s < strings; s++) {
    const y = padT + s * strGap;
    const sw = 1.0 + (s / (strings - 1)) * 1.3;
    parts.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + boardW}" y2="${y.toFixed(1)}" stroke="var(--fretboard-string)" stroke-width="${sw.toFixed(1)}"/>`,
      `<text x="10" y="${(y + 3).toFixed(1)}" text-anchor="middle" fill="var(--text-muted)" font-family="JetBrains Mono,monospace" font-size="8.5" font-weight="600">${tuning.labels[s]}</text>`,
    );
  }

  for (const d of dots) {
    if (d.s < 0 || d.s >= strings || d.f < 1 || d.f > frets) continue;
    const cx = padL + (d.f - 0.5) * fretW;
    const cy = padT + d.s * strGap;
    const fill =
      d.kind === 'root'
        ? accentVar
        : d.kind === 'done'
          ? 'var(--status-success)'
          : d.kind === 'guide'
            ? 'var(--status-info)'
            : 'var(--surface-raised)';
    const textFill = d.kind === 'note' ? 'var(--text-primary)' : 'var(--accent-contrast)';
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${dotR.toFixed(1)}" fill="${fill}" stroke="var(--border-strong)" stroke-width="1"/>`,
      `<text x="${cx.toFixed(1)}" y="${(cy + fontSz * 0.35).toFixed(1)}" text-anchor="middle" fill="${textFill}" font-family="JetBrains Mono,monospace" font-size="${fontSz}" font-weight="700">${escapeSvgText(d.label)}</text>`,
    );
  }

  parts.push('</svg>');
  return parts.join('');
}
