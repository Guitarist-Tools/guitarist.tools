import { visibleTabLibrary } from '../domain/studyTab';
import { getFolderBreadcrumbs, type CustomTabDocument, type TabFolder, type TabLibraryState } from '../domain/tabBuilder';
import { getActiveDocumentTrack } from '../domain/tabTracks';
import {
  getDefaultTuningForInstrument, inferTuningInstrument, MAX_OPEN_STRING_MIDI, MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning, type GuitarStringCount, type GuitarTuningConfig,
} from '../domain/tuning';
import { loadTabLibrary, persistTabLibraryChange } from '../state/tabLibraryDb';
import { collectAvailableTabCandidates } from '../tracks/tabSyncMath';
import { assertArgumentKeys, boundedInteger, creationId, McpToolError, optionalInteger, optionalString } from './arguments';
import { describeTab } from './library';
import { MAX_TAB_BARS, MAX_TAB_COLUMNS, parseTabBars } from './tabBars';
import type { ToolContext } from './tools';

type Args = Record<string, unknown>;
const editFields = ['title', 'artist', 'folderId', 'bpm', 'capo', 'trackName', 'bars'];
const UNSAVED_TAB_ERROR = 'Save or discard unsaved edits to this tab first.';

function page(args: Args, count: number, size: number, max: number) {
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? size, 'limit', 1, max);
  const end = Math.min(count, offset + limit);
  return { offset, end, nextOffset: end < count ? end : null };
}

function listFolders({ folders }: TabLibraryState, args: Args) {
  assertArgumentKeys(args, ['offset', 'limit']);
  const { offset, end, nextOffset } = page(args, folders.length, 20, 50);
  return {
    total: folders.length, nextOffset,
    folders: folders.slice(offset, end).map(({ id, name, parentId }) => ({
      id, name, parentId, path: getFolderBreadcrumbs(folders, id).map(folder => folder.name),
    })),
  };
}

// Use the same track keys as search_library, including multi-track documents and migrated IDs.
function locate(library: TabLibraryState, tabId: string) {
  const track = collectAvailableTabCandidates([], library.tabs).find(row => row.key === tabId);
  const doc = track && library.tabs.find(row => row.id === track.songId);
  if (!track || !doc) throw new McpToolError('Choose a current Tabs tabId starting with builder: from search_library.');
  const tuning = track.tuning ?? getDefaultTuningForInstrument(track.instrument ?? 'guitar');
  return { doc, track, tuning };
}

type Selection = ReturnType<typeof locate>;

function summary({ doc, track, tuning }: Selection) {
  return { ...describeTab(track), folderId: doc.folderId, bpm: doc.bpm, tuning, trackCount: doc.tracks?.length || 1 };
}

function readTab(selected: Selection, args: Args) {
  assertArgumentKeys(args, ['tabId', 'offset', 'limit']);
  const { bars } = selected.track;
  const { offset, end, nextOffset } = page(args, bars.length, 16, 64);
  if (offset >= bars.length) throw new McpToolError('offset is outside the track.');
  return {
    ...summary(selected), stringIndexOrder: '0 is the highest string',
    startBar: offset + 1, endBar: end, nextOffset, bars: bars.slice(offset, end),
  };
}

function createTuning(raw: unknown, active: GuitarTuningConfig) {
  if (raw === undefined) return active;
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > 8) {
    throw new McpToolError('midiNotes must contain 4–8 open strings, highest string first.');
  }
  const midiNotes = raw.map(n => boundedInteger(n, 'midiNotes', MIN_OPEN_STRING_MIDI, MAX_OPEN_STRING_MIDI));
  return normalizeGuitarTuning({ stringCount: midiNotes.length as GuitarStringCount, midiNotes });
}

function textField(value: unknown, name: string, max = 100) {
  const text = optionalString(value, name)?.trim();
  if (text === undefined || (!text && name !== 'artist') || text.length > max) {
    throw new McpToolError(`Invalid ${name} (maximum ${max} characters).`);
  }
  return text;
}

function metadata(args: Args, library: TabLibraryState) {
  const { folderId } = args;
  if (folderId !== undefined && folderId !== null && !library.folders.some(folder => folder.id === folderId)) {
    throw new McpToolError('Use a folderId from list_tab_folders or null for Tabs.');
  }
  return {
    ...(args.title !== undefined && { title: textField(args.title, 'title') }),
    ...(args.artist !== undefined && { artist: textField(args.artist, 'artist', 200) }),
    ...(folderId !== undefined && { folderId: folderId as string | null }),
    ...(args.bpm !== undefined && { bpm: boundedInteger(args.bpm, 'bpm', 1, 999) }),
  };
}

function trackFields(args: Args) {
  return {
    ...(args.capo !== undefined && { capo: boundedInteger(args.capo, 'capo', 0, 12) }),
    ...(args.trackName !== undefined && { trackName: textField(args.trackName, 'trackName') }),
  };
}

function replaceBars(args: Args, { track, doc, tuning }: Selection) {
  const start = optionalInteger(args.startBar, 'startBar');
  const offset = start === undefined ? 0 : boundedInteger(start, 'startBar', 1, track.bars.length) - 1;
  const bars = parseTabBars(args.bars, tuning, offset);
  if (start !== undefined && offset + bars.length > track.bars.length) {
    throw new McpToolError('The replacement extends beyond the selected track.');
  }
  const multiple = (doc.tracks?.length ?? 0) > 1;
  if (start === undefined && bars.length !== track.bars.length && (!args.allowResize || multiple)) {
    throw new McpToolError(multiple ? 'Keep the bar count of a multi-track score.'
      : 'Use startBar to edit a passage or allowResize to replace the entire track.');
  }
  if (multiple && bars.some((bar, i) => {
    const prior = track.bars[offset + i]!;
    return bar.beats !== (prior.beats ?? 4) || bar.beatType !== (prior.beatType ?? 4);
  })) throw new McpToolError('Keep the meter aligned across tracks.');
  const merged = start === undefined
    ? bars
    : [...track.bars.slice(0, offset), ...bars, ...track.bars.slice(offset + bars.length)];
  if (merged.length > MAX_TAB_BARS) {
    throw new McpToolError(`Tabs support at most ${MAX_TAB_BARS} bars.`);
  }
  const totalColumns = merged.reduce((sum, bar) => sum + bar.columns.length, 0);
  if (totalColumns > MAX_TAB_COLUMNS) {
    throw new McpToolError(`Tabs support at most ${MAX_TAB_COLUMNS} total steps across all bars.`);
  }
  return merged;
}

function editDocument(args: Args, selected: Selection, context: ToolContext, now: number, library: TabLibraryState) {
  const { doc, track } = selected;
  if (typeof args.expectedUpdatedAt !== 'string' || args.expectedUpdatedAt !== doc.updatedAt) {
    throw new McpToolError('The tab changed. Call read_tab and retry with its updatedAt.');
  }
  if (context.hasUnsavedTab?.(doc.id)) throw new McpToolError(UNSAVED_TAB_ERROR);
  if (!editFields.some(key => args[key] !== undefined)) throw new McpToolError('Supply at least one field to edit.');
  if (args.allowResize !== undefined && typeof args.allowResize !== 'boolean') throw new McpToolError('allowResize must be boolean.');
  if (args.bars === undefined && (args.startBar !== undefined || args.allowResize)) {
    throw new McpToolError('startBar and allowResize require bars.');
  }
  if (args.startBar !== undefined && args.allowResize) throw new McpToolError('Only a full replacement can resize a track.');
  const patch = { ...trackFields(args), ...(args.bars !== undefined && { bars: replaceBars(args, selected) }) };
  const activeId = getActiveDocumentTrack(doc).id;
  const targetId = (doc.tracks?.length ?? 0) > 1 ? track.trackId : activeId;
  const updatedAt = new Date(Math.max(now, (Date.parse(doc.updatedAt) || 0) + 1)).toISOString();
  const next = { ...doc, ...metadata(args, library), updatedAt, ...(targetId === activeId && patch) };
  if (doc.tracks?.length && Object.keys(patch).length) {
    const { trackName, ...props } = patch;
    next.tracks = doc.tracks.map(t => t.id === targetId ? { ...t, ...props, ...(trackName && { name: trackName }) } : t);
  }
  return next;
}

export async function tabTool(tool: string, args: Args, context: ToolContext) {
  const visible = (state: TabLibraryState) => visibleTabLibrary(state, context.mode.profile.id);
  if (tool === 'list_tab_folders') return listFolders(visible(await loadTabLibrary(true)), args);
  if (tool === 'create_tab_folder') {
    assertArgumentKeys(args, ['requestId', 'name', 'parentId']);
    const id = await creationId(args.requestId, 'folder');
    const name = textField(args.name, 'name');
    const parentId = args.parentId === undefined || args.parentId === null
      ? null
      : optionalString(args.parentId, 'parentId')?.trim();
    if (parentId === '') throw new McpToolError('parentId must be a folderId from list_tab_folders or null.');
    const now = new Date().toISOString();
    const saved = await persistTabLibraryChange(state => {
      if (state.folders.some(folder => folder.id === id)) return state;
      const visibleFolders = visible(state).folders;
      if (parentId && !visibleFolders.some(folder => folder.id === parentId)) {
        throw new McpToolError('Use a parentId from list_tab_folders or null for the Tabs root.');
      }
      const folder: TabFolder = { id, name, parentId: parentId ?? null, createdAt: now, updatedAt: now };
      return { ...state, folders: [...state.folders, folder] };
    });
    const folders = visible(saved).folders;
    const created = folders.find(folder => folder.id === id);
    if (!created) throw new McpToolError('This requestId is unavailable. Choose a new requestId.');
    return {
      id: created.id,
      name: created.name,
      parentId: created.parentId,
      path: getFolderBreadcrumbs(folders, created.id).map(folder => folder.name),
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    };
  }
  if (tool === 'create_tab') {
    assertArgumentKeys(args, ['requestId', 'midiNotes', ...editFields]);
    const id = await creationId(args.requestId, 'tabdoc');
    const now = new Date().toISOString();
    const saved = await persistTabLibraryChange(state => {
      // A retry must work even if the active tuning or original folder has changed.
      if (state.tabs.some(tab => tab.id === id)) return state;
      const tuning = createTuning(args.midiNotes, context.data.guitarTuning);
      const bass = inferTuningInstrument(tuning) === 'bass';
      const info = metadata(args, visible(state));
      if (!info.title) throw new McpToolError('Supply a tab title.');
      const doc: CustomTabDocument = {
        id, artist: '', folderId: null, bpm: 120, role: bass ? 'bass' : 'rhythm',
        trackName: bass ? 'Bass' : 'Rhythm Guitar', ...info, title: info.title, ...trackFields(args),
        tuning, bars: parseTabBars(args.bars, tuning), createdAt: now, updatedAt: now,
      };
      return { ...state, tabs: [doc, ...state.tabs] };
    });
    const library = visible(saved);
    const doc = library.tabs.find(tab => tab.id === id)!;
    const tracks = collectAvailableTabCandidates([], [doc]);
    const active = tracks.find(track => track.trackId === doc.activeTrackId) ?? tracks[0];
    if (!active) throw new McpToolError('The saved tab has no playable track.');
    return summary({ doc, track: active, tuning: active.tuning ?? getDefaultTuningForInstrument(active.instrument ?? 'guitar') });
  }
  const tabId = optionalString(args.tabId, 'tabId')?.trim();
  if (!tabId) throw new McpToolError('Supply a tabId from search_library or create_tab.');
  if (tool === 'read_tab') return readTab(locate(visible(await loadTabLibrary(true)), tabId), args);

  assertArgumentKeys(args, ['tabId', 'expectedUpdatedAt', 'startBar', 'allowResize', ...editFields]);
  const now = Date.now();
  let targetDocId: string | null = null;
  const checkUnsaved = () => {
    if (targetDocId && context.hasUnsavedTab?.(targetDocId)) {
      throw new McpToolError(UNSAVED_TAB_ERROR);
    }
  };
  const saved = await persistTabLibraryChange(state => {
    const library = visible(state);
    const selected = locate(library, tabId);
    targetDocId = selected.doc.id;
    // Advanced may display a tab at the root while its Classic folder is hidden.
    const tabs = state.tabs.map(doc => doc.id === selected.doc.id
      ? editDocument(args, { ...selected, doc }, context, now, library)
      : doc);
    return { ...state, tabs };
  }, checkUnsaved);
  return summary(locate(visible(saved), tabId));
}
