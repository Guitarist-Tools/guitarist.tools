/** Inlined in each HTML head before styles load. Keep this script dependency-free. */
(() => {
  type Theme = import('../domain/types').ThemePreference;
  type Accent = import('../domain/types').AccentPreference;
  type FretMarkerStyle = import('../domain/types').FretMarkerStyle;
  const themeKey = 'color-scheme';
  const accentKey = 'color-accent';
  const markerKey = 'fretboard-markers';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const presets = {
    light: { scheme: 'light', accent: 'indigo', canvas: '#fafafa' },
    dark: { scheme: 'dark', accent: 'indigo', canvas: '#09090b' },
    studio: { scheme: 'dark', accent: 'teal', canvas: '#22282c' },
    walnut: { scheme: 'dark', accent: 'copper', canvas: '#2b211d' },
    manuscript: { scheme: 'light', accent: 'blue', canvas: '#e9e4d5' },
  } as const;
  const accents = ['indigo', 'teal', 'copper', 'blue'] as const;
  const markerStyles: Record<FretMarkerStyle, true> = {
    dots: true,
    bars: true,
    triangles: true,
    sideDots: true,
    none: true,
  };

  function read(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function write(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // The in-memory preference still works with storage disabled.
    }
  }

  function readTheme(): Theme {
    const value = read(themeKey);
    return value && Object.hasOwn(presets, value) ? value as Theme : 'system';
  }

  function readAccent(): Accent {
    const value = read(accentKey);
    return accents.find((accent) => accent === value) ?? 'default';
  }

  function readFretMarkers(): FretMarkerStyle {
    const value = read(markerKey);
    return value && Object.hasOwn(markerStyles, value) ? value as FretMarkerStyle : 'dots';
  }

  function getPreset(preference: Theme) {
    return presets[preference === 'system' ? (system.matches ? 'dark' : 'light') : preference];
  }

  function apply(preference: Theme, accent: Accent) {
    const preset = getPreset(preference);
    const root = document.documentElement;
    root.dataset.preset = preference;
    root.dataset.theme = preset.scheme;
    root.dataset.accent = accent === 'default' ? preset.accent : accent;
    root.style.colorScheme = preset.scheme;
    root.style.setProperty('--theme-canvas', preset.canvas);
    const schemeMeta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (schemeMeta) schemeMeta.content = preset.scheme;
    const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColorMeta) themeColorMeta.content = preset.canvas;
    return { preference, accent, resolvedScheme: preset.scheme, systemPrefersDark: system.matches };
  }

  let snapshot = { ...apply(readTheme(), readAccent()), fretMarkers: readFretMarkers() };

  // Inlays don't change the palette or require a layout flush and canvas repaint.
  function updateMarkers(fretMarkers: FretMarkerStyle) {
    if (snapshot.fretMarkers === fretMarkers) return;
    snapshot = { ...snapshot, fretMarkers };
    window.dispatchEvent(new Event('gt:fret-markers-changed'));
  }

  function update(preference: Theme, accent: Accent) {
    // Switch ink and paper in the same frame. Hover transitions on individual
    // controls otherwise leave light labels on light surfaces during a switch.
    const root = document.documentElement;
    root.setAttribute('data-changing-theme', '');
    snapshot = { ...apply(preference, accent), fretMarkers: snapshot.fretMarkers };
    void root.offsetWidth;
    root.removeAttribute('data-changing-theme');
    window.dispatchEvent(new CustomEvent('gt:theme-changed', { detail: preference }));
  }

  window.gtAppearance = {
    getSnapshot: () => snapshot,
    getPreset,
    setPreference(preference) {
      write(themeKey, preference === 'system' ? null : preference);
      update(preference, snapshot.accent);
    },
    setAccent(accent) {
      write(accentKey, accent === 'default' ? null : accent);
      update(snapshot.preference, accent);
    },
    setFretMarkers(fretMarkers) {
      write(markerKey, fretMarkers === 'dots' ? null : fretMarkers);
      updateMarkers(fretMarkers);
    },
  };

  system.addEventListener('change', () => update(snapshot.preference, snapshot.accent));
  window.addEventListener('storage', ({ key, storageArea }) => {
    try {
      if (storageArea !== localStorage) return;
      if (key === null || key === markerKey) {
        updateMarkers(readFretMarkers());
      }
      if (key === null || key === themeKey || key === accentKey) {
        update(readTheme(), readAccent());
      }
    } catch {
      // Ignore storage events when localStorage access is blocked.
    }
  });
})();
