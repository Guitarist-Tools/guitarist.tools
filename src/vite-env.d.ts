/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface Window {
  gtAppearance: {
    getPreset(value: import('./domain/types').ThemePreference): {
      scheme: 'light' | 'dark';
      accent: Exclude<import('./domain/types').AccentPreference, 'default'>;
    };
    getSnapshot(): {
      preference: import('./domain/types').ThemePreference;
      accent: import('./domain/types').AccentPreference;
      fretMarkers: import('./domain/types').FretMarkerStyle;
      resolvedScheme: 'light' | 'dark';
      systemPrefersDark: boolean;
    };
    setPreference(value: import('./domain/types').ThemePreference): void;
    setAccent(value: import('./domain/types').AccentPreference): void;
    setFretMarkers(value: import('./domain/types').FretMarkerStyle): void;
  };
}
