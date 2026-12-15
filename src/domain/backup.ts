import { APP_EDITION } from '../config/appEdition';
import { normalizePracticeDataWithDefaults, withoutProviderKeys } from './practiceNormalization';
import { getDefaultTuningForInstrument } from './tuning';
import type { CustomTabDocument, TabEditorTrack, TabFolder, TabLibraryState } from './tabBuilder';
import type { TabBar } from './tabModel';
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
  | { ok: false; error: 'invalidJson' | 'invalidFormat' | 'unsupportedVersion' };

/** Wraps practice state and Tab Builder library in a versioned, portable JSON envelope (v3). */
export function serializeBackup(data: PracticeData, tabLibrary?: TabLibraryState): string {
  const envelope: BackupEnvelope = {
    app: APP_EDITION.brandName,
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    data: withoutProviderKeys(data),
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
    return { ok: false, error: 'invalidJson' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'invalidFormat' };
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
    return { ok: false, error: 'unsupportedVersion' };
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

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function deduplicateById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function isValidTabBar(val: unknown): val is TabBar {
  return (
    isPlainObject(val) &&
    Array.isArray(val.columns) &&
    typeof val.stepsPerBar === 'number' &&
    Number.isFinite(val.stepsPerBar) &&
    val.stepsPerBar > 0
  );
}

function normalizeTabFolder(val: unknown): TabFolder | null {
  if (!isPlainObject(val)) return null;
  if (typeof val.id !== 'string' || val.id.trim().length === 0) return null;
  if (typeof val.name !== 'string' || val.name.trim().length === 0) return null;
  return {
    id: val.id,
    name: val.name,
    parentId: typeof val.parentId === 'string' ? val.parentId : null,
    createdAt: typeof val.createdAt === 'string' ? val.createdAt : '',
    updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : '',
  };
}

function normalizeTabTrack(val: unknown): TabEditorTrack | null {
  if (!isPlainObject(val)) return null;
  if (typeof val.id !== 'string' || val.id.trim().length === 0) return null;
  if (typeof val.name !== 'string') return null;
  if (!Array.isArray(val.bars)) return null;
  const bars = val.bars.filter(isValidTabBar);
  return {
    ...(val as unknown as TabEditorTrack),
    id: val.id,
    name: val.name,
    role: typeof val.role === 'string' ? (val.role as TabEditorTrack['role']) : 'rhythm',
    bars,
  };
}

function normalizeTabDocument(val: unknown): CustomTabDocument | null {
  if (!isPlainObject(val)) return null;
  if (typeof val.id !== 'string' || val.id.trim().length === 0) return null;
  if (typeof val.title !== 'string') return null;
  const hasRawBars = Array.isArray(val.bars);
  const rawTracks = Array.isArray(val.tracks)
    ? val.tracks.map(normalizeTabTrack).filter((track): track is TabEditorTrack => track !== null)
    : undefined;
  if (!hasRawBars && (!rawTracks || rawTracks.length === 0)) return null;
  const bars = hasRawBars ? (val.bars as unknown[]).filter(isValidTabBar) : rawTracks![0]!.bars;
  const bpm =
    typeof val.bpm === 'number' && Number.isFinite(val.bpm) && val.bpm > 0 ? val.bpm : 120;
  const doc: CustomTabDocument = {
    ...(val as unknown as CustomTabDocument),
    id: val.id,
    title: val.title,
    artist: typeof val.artist === 'string' ? val.artist : '',
    folderId: typeof val.folderId === 'string' ? val.folderId : null,
    bpm,
    bars,
    createdAt: typeof val.createdAt === 'string' ? val.createdAt : '',
    updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : '',
  };
  if (rawTracks && rawTracks.length > 0) {
    doc.tracks = rawTracks;
    if (
      typeof val.activeTrackId !== 'string' ||
      !rawTracks.some((track) => track.id === val.activeTrackId)
    ) {
      doc.activeTrackId = rawTracks[0]!.id;
    }
  } else {
    delete doc.tracks;
    delete doc.activeTrackId;
  }
  return doc;
}

function parseOptionalTabLibrary(raw: unknown): TabLibraryState | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.version !== 1 || !Array.isArray(raw.folders) || !Array.isArray(raw.tabs)) {
    return undefined;
  }
  const folders = deduplicateById(
    raw.folders.map(normalizeTabFolder).filter((folder): folder is TabFolder => folder !== null),
  );
  const tabs = deduplicateById(
    raw.tabs.map(normalizeTabDocument).filter((tab): tab is CustomTabDocument => tab !== null),
  );
  const transcriptions = Array.isArray(raw.transcriptions)
    ? raw.transcriptions.filter(
        (item): item is NonNullable<TabLibraryState['transcriptions']>[number] =>
          isPlainObject(item) && typeof item.id === 'string' && item.id.trim().length > 0,
      )
    : undefined;
  return {
    version: 1,
    folders,
    tabs,
    ...(transcriptions ? { transcriptions } : {}),
  };
}
