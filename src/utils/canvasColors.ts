/** Resolve deferred CSS colors once when rebuilding a canvas palette. */
export function resolveCanvasTokens<K extends string>(
  el: HTMLElement,
  spec: Record<K, readonly [string, string]>,
): Record<K, string> {
  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  el.appendChild(probe);
  const out = {} as Record<K, string>;
  try {
    for (const key of Object.keys(spec) as K[]) {
      const [varName, fallback] = spec[key];
      probe.style.color = `var(${varName}, ${fallback})`;
      const computed = getComputedStyle(probe).color;
      out[key] = computed && !computed.includes('light-dark(') ? computed : fallback;
    }
  } finally {
    probe.remove();
  }
  return out;
}
