import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LandingRigApp, type RigAuditionAction } from './LandingRigApp';

const mountedRoots = new WeakMap<HTMLElement, Root>();

/**
 * Lazily mounts the real playable React `RigBoardView` + real NAM WASM `TabPlaybackEngine`
 * inside a landing page preview frame. This module is NEVER imported on initial landing load.
 */
export function mountLiveRigPlayer(host: HTMLElement, initialAction?: RigAuditionAction): void {
  if (mountedRoots.has(host)) return;
  host.innerHTML = '';
  const root = createRoot(host);
  mountedRoots.set(host, root);
  root.render(createElement(LandingRigApp, { host, initialAction }));
}
