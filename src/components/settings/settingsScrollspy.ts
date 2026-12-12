export const SETTINGS_SECTION_IDS = [
  'general',
  'instrument',
  'audio',
  'sync',
  'ai',
  'mcp',
  'data',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export interface SettingsSectionTarget {
  readonly id: SettingsSectionId;
  readonly heading: HTMLElement;
  readonly natural: number;
  readonly top: number;
  readonly activeFrom: number;
}

const BOTTOM_SCROLL_TOLERANCE_PX = 2;

/**
 * Resolves which Settings section heading should be highlighted as current for the
 * current scroll offset and viewport height, handling bottom-of-page clamping and
 * pages that fit entirely within the viewport.
 */
export function computeActiveSettingsSection(params: {
  readonly targets: readonly Pick<SettingsSectionTarget, 'id' | 'natural' | 'activeFrom'>[];
  readonly scrollY: number;
  readonly innerHeight: number;
  readonly scrollHeight: number;
}): SettingsSectionId {
  const { targets, scrollY, innerHeight, scrollHeight } = params;
  if (targets.length === 0) return 'general';

  if (scrollY > 0 && scrollY + innerHeight >= scrollHeight - BOTTOM_SCROLL_TOLERANCE_PX) {
    return targets[targets.length - 1]!.id;
  }

  if (scrollHeight <= innerHeight) {
    let current = targets[0]!.id;
    for (const { id, natural } of targets) {
      if (natural > scrollY + BOTTOM_SCROLL_TOLERANCE_PX) break;
      current = id;
    }
    return current;
  }

  let current = targets[0]!.id;
  for (const { id, activeFrom } of targets) {
    if (activeFrom > scrollY) break;
    current = id;
  }
  return current;
}

/**
 * Coalesces high-frequency scroll/resize triggers to one callback per animation frame
 * and cancels any pending frame cleanly when disposed.
 */
export function createScrollspyScheduler(
  update: () => void,
  requestFrame: (cb: () => void) => number,
  cancelFrame: (id: number) => void,
): { readonly schedule: () => void; readonly cancel: () => void } {
  let rafId: number | null = null;
  let disposed = false;

  const schedule = () => {
    if (disposed || rafId !== null) return;
    rafId = requestFrame(() => {
      rafId = null;
      if (!disposed) update();
    });
  };

  const cancel = () => {
    disposed = true;
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  };

  return { schedule, cancel };
}
