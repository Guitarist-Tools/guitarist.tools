import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LiveInputCleanupRow } from './LiveInputCleanupRow';

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  let idSeq = 0;
  return {
    ...actual,
    useId: () => `cleanup-id-${++idSeq}`,
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

type TreeElement = ReactElement<Record<string, unknown>>;

function collectElements(node: ReactNode, out: TreeElement[] = []): TreeElement[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as TreeElement;
  out.push(el);
  if (el.props?.children) collectElements(el.props.children as ReactNode, out);
  return out;
}

describe('LiveInputCleanupRow', () => {
  it('renders OS Input Gain slider with dB readout when available and updates scalar on change', () => {
    const onOsInputGainChange = vi.fn();
    const onHumFilterChange = vi.fn();
    const onLearnGate = vi.fn();

    const tree = LiveInputCleanupRow({
      osInputGain: { available: true, scalar: 0.5, db: -12, minDb: -24, maxDb: 0 },
      inputHumFilter: '60hz',
      isLive: true,
      isLearningGate: false,
      onOsInputGainChange,
      onHumFilterChange,
      onLearnGate,
    });

    const elements = collectElements(tree);
    const range = elements.find((el) => el.type === 'input' && el.props.type === 'range');
    expect(range).toBeDefined();
    expect(range!.props.value).toBe(50);
    expect(range!.props['aria-valuetext']).toBe('50% (-12.0 dB)');
    const label = elements.find((el) => el.type === 'label' && el.props.htmlFor === range!.props.id);
    expect(label).toBeDefined();
    expect(label!.props.children).toBe('rig.live.osInputGain');
    const readout = elements.find(
      (el) =>
        el.type === 'span' &&
        typeof el.props.className === 'string' &&
        el.props.className.includes('cleanupReadout'),
    );
    expect(readout?.props['aria-hidden']).toBe('true');
    (range!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '35' } });
    expect(onOsInputGainChange).toHaveBeenCalledWith(0.35);

    const select = elements.find((el) => el.type === 'select');
    expect(select?.props.value).toBe('60hz');
    (select!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '50hz' } });
    expect(onHumFilterChange).toHaveBeenCalledWith('50hz');
  });

  it('hides OS Input Gain slider when unavailable and disables Learn Gate when idle', () => {
    const tree = LiveInputCleanupRow({
      osInputGain: { available: false, scalar: 1, db: null, minDb: null, maxDb: null },
      inputHumFilter: 'off',
      isLive: false,
      isLearningGate: false,
      onOsInputGainChange: vi.fn(),
      onHumFilterChange: vi.fn(),
      onLearnGate: vi.fn(),
    });

    const elements = collectElements(tree);
    const range = elements.find((el) => el.type === 'input' && el.props.type === 'range');
    expect(range).toBeUndefined();

    const learnBtn = elements.find((el) => typeof el.type === 'function' && el.props.disabled === true);
    expect(learnBtn).toBeDefined();
    expect(learnBtn!.props['aria-busy']).toBe(false);
  });
});
