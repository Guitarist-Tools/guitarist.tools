import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlobFile } from './blobDownload';

const origDocument = globalThis.document;
const origWindow = globalThis.window;
const origCreateObjectUrl = URL.createObjectURL;
const origRevokeObjectUrl = URL.revokeObjectURL;

afterEach(() => {
  Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
  URL.createObjectURL = origCreateObjectUrl;
  URL.revokeObjectURL = origRevokeObjectUrl;
});

describe('downloadBlobFile', () => {
  it('appends hidden anchor to body, clicks, removes, and defers URL revocation for Safari', () => {
    const events: string[] = [];
    const anchor = {
      href: '',
      download: '',
      style: { display: '' },
      click: vi.fn(() => {
        events.push('click');
      }),
      remove: vi.fn(() => {
        events.push('remove');
      }),
    };
    const appendChild = vi.fn(() => {
      events.push('append');
    });

    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn(() => anchor),
        body: { appendChild },
      },
      configurable: true,
    });

    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: vi.fn((fn: () => void, ms: number) => {
          events.push('schedule-revoke');
          scheduled.push({ fn, ms });
          return 1;
        }),
      },
      configurable: true,
    });

    URL.createObjectURL = vi.fn(() => 'blob:https://guitarist.tools/mock-export');
    const revokeSpy = vi.fn(() => {
      events.push('revoke');
    });
    URL.revokeObjectURL = revokeSpy;

    const blob = new Blob(['{"ok":true}'], { type: 'application/json' });
    downloadBlobFile(blob, 'backup.json');

    expect(anchor.href).toBe('blob:https://guitarist.tools/mock-export');
    expect(anchor.download).toBe('backup.json');
    expect(anchor.style.display).toBe('none');
    expect(events).toEqual(['append', 'click', 'remove', 'schedule-revoke']);
    expect(revokeSpy).not.toHaveBeenCalled();

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(1000);
    scheduled[0]!.fn();
    expect(revokeSpy).toHaveBeenCalledWith('blob:https://guitarist.tools/mock-export');
  });
});
