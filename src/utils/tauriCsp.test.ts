import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function parseCsp(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const name = tokens[0]?.toLowerCase();
    if (!name) continue;
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

describe('tauri.conf.json WebView CSP', () => {
  const confPath = resolve(process.cwd(), 'src-tauri/tauri.conf.json');
  const conf = JSON.parse(readFileSync(confPath, 'utf8')) as {
    app?: { security?: { csp?: string | null; devCsp?: string | null } };
  };
  const cspRaw = conf.app?.security?.csp;
  const devCspRaw = conf.app?.security?.devCsp;

  it('defines a non-empty production CSP with core hardening directives', () => {
    expect(typeof cspRaw).toBe('string');
    expect(cspRaw!.trim().length).toBeGreaterThan(0);

    const csp = parseCsp(cspRaw!);
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('frame-src')).toEqual(["'none'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
  });

  it('keeps production script-src tight while allowing WASM and AudioWorklet blobs', () => {
    const scriptSrc = parseCsp(cspRaw!).get('script-src') ?? [];
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc).toContain('blob:');
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain('*');
  });

  it('covers runtime workers, styles, fonts, images, media, and connect origins', () => {
    const csp = parseCsp(cspRaw!);

    expect(csp.get('worker-src')).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    expect(csp.get('child-src')).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    expect(csp.get('style-src')).toEqual(
      expect.arrayContaining(["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com']),
    );
    expect(csp.get('font-src')).toEqual(
      expect.arrayContaining(["'self'", 'data:', 'https://fonts.gstatic.com']),
    );
    expect(csp.get('img-src')).toEqual(
      expect.arrayContaining(["'self'", 'data:', 'blob:', 'http://127.0.0.1:*']),
    );
    expect(csp.get('media-src')).toEqual(
      expect.arrayContaining(["'self'", 'blob:', 'data:', 'mediastream:', 'http://127.0.0.1:*']),
    );
    expect(csp.get('connect-src')).toEqual(
      expect.arrayContaining([
        "'self'",
        'ipc:',
        'http://ipc.localhost',
        'https://ipc.localhost',
        'http://127.0.0.1:*',
        'https://api.github.com',
        'https://generativelanguage.googleapis.com',
        'blob:',
        'data:',
      ]),
    );
  });

  it('allows Vite dev HMR only in devCsp without weakening production csp', () => {
    expect(typeof devCspRaw).toBe('string');
    const devCsp = parseCsp(devCspRaw!);
    const prodCsp = parseCsp(cspRaw!);

    expect(devCsp.get('connect-src')).toContain('ws://localhost:5179');
    expect(devCsp.get('connect-src')).toContain('http://localhost:5179');
    expect(prodCsp.get('connect-src')).not.toContain('ws://localhost:5179');
    expect(prodCsp.get('connect-src')).not.toContain('http://localhost:5179');
    expect(devCsp.get('object-src')).toEqual(["'none'"]);
    expect(devCsp.get('frame-ancestors')).toEqual(["'none'"]);
  });
});
