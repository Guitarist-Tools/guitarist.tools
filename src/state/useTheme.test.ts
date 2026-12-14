import { describe, expect, it } from 'vitest';
import { getAppearance } from './useTheme';

describe('getAppearance fallback', () => {
  it('provides a safe in-memory fallback when window.gtAppearance is unavailable', () => {
    const api = getAppearance();
    expect(api.getPreset('manuscript')).toEqual({ scheme: 'light', accent: 'blue' });
    expect(api.getPreset('walnut')).toEqual({ scheme: 'dark', accent: 'copper' });

    api.setPreference('studio');
    api.setAccent('teal');
    api.setFretMarkers('triangles');
    expect(api.getSnapshot()).toMatchObject({
      preference: 'studio',
      accent: 'teal',
      fretMarkers: 'triangles',
      resolvedScheme: 'dark',
    });

    api.setPreference('system');
    api.setAccent('default');
    api.setFretMarkers('dots');
  });
});
