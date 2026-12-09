import type { InstrumentFamily, WorkspaceModeState } from '../domain/modes/types';

export interface AppEditionConfig {
  readonly id: InstrumentFamily;
  readonly brandName: 'guitarist.tools' | 'bassist.tools';
  readonly brandPrimary: 'guitarist' | 'bassist';
  readonly brandTld: '.tools';
  readonly defaultWorkspaceMode: WorkspaceModeState;
  readonly acceptedBackupApps: readonly ('guitarist.tools' | 'bassist.tools')[];
  readonly lockedInstrument?: InstrumentFamily;
}

function resolveEditionId(): InstrumentFamily {
  try {
    const raw = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_APP_EDITION;
    if (raw === 'bass') return 'bass';
  } catch {
    // Non-Vite test runners default safely to guitar edition.
  }
  return 'guitar';
}

const EDITION_ID = resolveEditionId();

/** Build-time edition metadata enabling a zero-fork `bassist.tools` build with portable backups. */
export const APP_EDITION: AppEditionConfig =
  EDITION_ID === 'bass'
    ? {
        id: 'bass',
        brandName: 'bassist.tools',
        brandPrimary: 'bassist',
        brandTld: '.tools',
        defaultWorkspaceMode: { instrument: 'bass', profile: 'classic' },
        acceptedBackupApps: ['guitarist.tools', 'bassist.tools'],
      }
    : {
        id: 'guitar',
        brandName: 'guitarist.tools',
        brandPrimary: 'guitarist',
        brandTld: '.tools',
        defaultWorkspaceMode: { instrument: 'guitar', profile: 'classic' },
        acceptedBackupApps: ['guitarist.tools', 'bassist.tools'],
      };
