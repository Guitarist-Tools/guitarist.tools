import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { TabImportStatus, type TabImportStatusProps } from './TabImportStatus';

function renderStatusHtml(props: TabImportStatusProps): string {
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  return renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, createElement(TabImportStatus, props)),
    ),
  );
}

function captureStatusTree(props: TabImportStatusProps): ReactNode {
  let captured: ReactNode = null;
  function Capture(innerProps: TabImportStatusProps) {
    captured = TabImportStatus(innerProps);
    return captured;
  }
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  renderToStaticMarkup(
    createElement(
      PracticeContext.Provider,
      { value: ctx },
      createElement(I18nProvider, null, createElement(Capture, props)),
    ),
  );
  return captured;
}

function findElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    findElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

describe('TabImportStatus', () => {
  it('renders running, attention, and saved states with semantic attributes and no aria-live inside buttons', () => {
    const runningHtml = renderStatusHtml({
      state: 'running',
      name: 'etude.pdf',
      current: 2,
      done: 1,
      total: 5,
      onOpen: () => {},
    });
    expect(runningHtml).toContain('data-tab-import="running"');
    expect(runningHtml).toContain('upload_file');
    expect(runningHtml).toContain('Strip 2 · 1 of 5 strips complete');
    expect(runningHtml).toContain('Show progress');
    expect(runningHtml).toContain('<progress');
    expect(runningHtml).toContain('value="1"');
    expect(runningHtml).toContain('max="5"');
    expect(runningHtml).not.toContain('aria-live');

    const attentionHtml = renderStatusHtml({
      state: 'attention',
      name: 'etude.pdf',
      done: 2,
      total: 5,
      onOpen: () => {},
    });
    expect(attentionHtml).toContain('data-tab-import="attention"');
    expect(attentionHtml).toContain('error');
    expect(attentionHtml).toContain('Needs attention');
    expect(attentionHtml).toContain('Show progress');
    expect(attentionHtml).not.toContain('aria-live');

    const savedHtml = renderStatusHtml({
      state: 'saved',
      name: 'etude.pdf',
      onOpen: () => {},
      onDismiss: () => {},
    });
    expect(savedHtml).toContain('data-tab-import="saved"');
    expect(savedHtml).toContain('check_circle');
    expect(savedHtml).toContain('Saved to Tabs');
    expect(savedHtml).toContain('Open tab');
    expect(savedHtml).toContain('aria-label="Dismiss"');
    expect(savedHtml).not.toContain('aria-live');
  });

  it('guards total <= 1 so progress bar is omitted and literal "0" is never rendered', () => {
    const zeroHtml = renderStatusHtml({
      state: 'running',
      name: 'single.pdf',
      done: 0,
      total: 0,
      onOpen: () => {},
    });
    expect(zeroHtml).not.toContain('<progress');
    expect(zeroHtml).not.toContain('>0<');
    expect(zeroHtml).not.toMatch(/<\/button>0<\/div>/);
    expect(zeroHtml).toContain('Importing');

    const oneHtml = renderStatusHtml({
      state: 'running',
      name: 'single.pdf',
      done: 0,
      total: 1,
      onOpen: () => {},
    });
    expect(oneHtml).not.toContain('<progress');
    expect(oneHtml).toContain('Importing');

    const fiveHtml = renderStatusHtml({
      state: 'running',
      name: 'multi.pdf',
      done: 2,
      total: 5,
      onOpen: () => {},
    });
    expect(fiveHtml).toContain('<progress');
    expect(fiveHtml).toContain('value="2"');
    expect(fiveHtml).toContain('max="5"');
  });

  it('omits empty name cleanly from accessible text and title without label-in-name mismatch', () => {
    const html = renderStatusHtml({
      state: 'running',
      name: '   ',
      onOpen: () => {},
    });
    const openBtnMatch = /<button[^>]*>([\s\S]*?)<\/button>/.exec(html);
    expect(openBtnMatch).not.toBeNull();
    const visibleAccessibleText = openBtnMatch![1]!
      .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/<[^>]+>/g, '');
    expect(visibleAccessibleText).toBe('Tab import · Importing · Show progress');
    expect(html).not.toContain('·  ·');
    expect(html).not.toContain('title=');
  });

  it('invokes onOpen and onDismiss handlers and omits dismiss button when onDismiss is absent', () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();

    const withoutDismiss = captureStatusTree({ state: 'running', name: 'scan.pdf', onOpen });
    const buttonsWithoutDismiss = findElements(withoutDismiss, el => el.type === 'button');
    expect(buttonsWithoutDismiss).toHaveLength(1);
    (buttonsWithoutDismiss[0]!.props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledTimes(1);

    const withDismiss = captureStatusTree({ state: 'saved', name: 'scan.pdf', onOpen, onDismiss });
    const buttonsWithDismiss = findElements(withDismiss, el => el.type === 'button');
    expect(buttonsWithDismiss).toHaveLength(2);
    expect(buttonsWithDismiss[1]!.props['aria-label']).toBe('Dismiss');
    (buttonsWithDismiss[1]!.props.onClick as () => void)();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
