import { APP_EDITION } from '../config/appEdition';
import { normalizePracticeDataWithDefaults } from './practiceNormalization';
import { getDefaultTuningForInstrument } from './tuning';
import type { TabLibraryState } from './tabBuilder';
import type { PracticeData } from './types';

export interface BackupEnvelope {
  app: 'guitarist.tools' | 'bassist.tools';
  schemaVersion: 2 | 3;
  exportedAt: string;
  data: PracticeData;
  tabLibrary?: TabLibraryState;
}

export type BackupParseResult =
  | { ok: true; data: PracticeData; tabLibrary?: TabLibraryState }
  | { ok: false; error: string };

/** Wraps practice state and Tab Builder library in a versioned, portable JSON envelope (v3). */
export function serializeBackup(data: PracticeData, tabLibrary?: TabLibraryState): string {
  const envelope: BackupEnvelope = {
    app: APP_EDITION.brandName,
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    data,
    ...(tabLibrary ? { tabLibrary } : {}),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Validates and parses a v2 or v3 JSON backup string, returning a safe result without throwing. */
export function parseBackup(raw: string, fallback: PracticeData): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse backup.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup file format is unrecognized.' };
  }

  const record = parsed as Record<string, unknown>;
  const isSupportedVersion = record.schemaVersion === 2 || record.schemaVersion === 3;
  const isAcceptedApp =
    typeof record.app === 'string' &&
    (APP_EDITION.acceptedBackupApps as readonly string[]).includes(record.app);

  if (
    !isAcceptedApp ||
    !isSupportedVersion ||
    !record.data ||
    typeof record.data !== 'object' ||
    Array.isArray(record.data)
  ) {
    return { ok: false, error: 'Unsupported backup format or schema version.' };
  }

  const payload = record.data as Partial<PracticeData>;
  const appDefaultInstrument = record.app === 'bassist.tools' ? 'bass' : 'guitar';
  const fallbackInstrument = fallback.workspaceMode?.instrument ?? 'guitar';
  const fallbackWithAppMode: PracticeData = {
    ...fallback,
    guitarTuning:
      appDefaultInstrument === fallbackInstrument
        ? fallback.guitarTuning
        : getDefaultTuningForInstrument(appDefaultInstrument),
    workspaceMode: {
      instrument: appDefaultInstrument,
      profile: fallback.workspaceMode?.profile ?? 'classic',
    },
  };
  const merged = normalizePracticeDataWithDefaults({ ...payload, version: 2 }, fallbackWithAppMode);
  const tabLibrary = parseOptionalTabLibrary(record.tabLibrary);
  return { ok: true, data: merged, ...(tabLibrary ? { tabLibrary } : {}) };
}

function parseOptionalTabLibrary(raw: unknown): TabLibraryState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<TabLibraryState>;
  if (candidate.version !== 1 || !Array.isArray(candidate.folders) || !Array.isArray(candidate.tabs)) {
    return undefined;
  }
  return candidate as TabLibraryState;
}
