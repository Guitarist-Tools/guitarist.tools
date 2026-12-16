import { APP_EDITION } from '../../config/appEdition';
import type { SavedTuning } from '../savedTunings';
import type { CustomTabDocument } from '../tabBuilder';
import { getDocumentTracks } from '../tabTracks';
import type { TabBar, TabTrack, TabTrackRole, UploadedTabSong } from '../tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from '../tuning';

export const DEFAULT_GUITAR_TUNING = formatTuningSummary(DEFAULT_GUITAR_TUNING_CONFIG);
export const EXPORT_BRAND_DOMAIN = APP_EDITION.brandName;
export const EXPORT_BRAND_URL = `https://${APP_EDITION.brandName}`;

export interface TabPdfTrack {
  readonly name?: string;
  readonly role?: TabTrackRole;
  readonly bpm: number;
  readonly tuning?: string;
  readonly guitarTuning?: GuitarTuningConfig;
  readonly bars: readonly TabBar[];
  readonly rawAscii?: string;
  readonly notes?: readonly string[];
}

export interface TabPdfDocument {
  readonly title: string;
  readonly artist?: string;
  readonly subtitle?: string;
  readonly tuning?: string;
  readonly guitarTuning?: GuitarTuningConfig;
  readonly bpm?: number;
  readonly notes?: readonly string[];
  readonly tracks: readonly TabPdfTrack[];
}

const ROLE_LABELS: Readonly<Record<TabTrackRole, string>> = {
  rhythm: 'Rhythm Guitar',
  lead: 'Lead Guitar',
  solo: 'Solo Guitar',
  clean: 'Clean Guitar',
  bass: 'Bass',
  custom: 'Tab',
};

/** Returns a human-readable track role label for PDF headers. */
export function formatTrackRoleLabel(role?: TabTrackRole): string {
  return role ? ROLE_LABELS[role] : 'Guitar Tab';
}

/** Converts a single `TabTrack` (from Tabs Studio or Session Runner) into a `TabPdfDocument`. */
export function tabTrackToPdfDocument(
  track: TabTrack,
  meta?: {
    title?: string;
    artist?: string;
    subtitle?: string;
    notes?: readonly string[];
    guitarTuning?: GuitarTuningConfig;
  },
  savedTunings?: readonly SavedTuning[],
): TabPdfDocument {
  const title = meta?.title?.trim() || track.name.trim() || 'Untitled Guitar Tab';
  const resolvedTuning = normalizeGuitarTuning(track.tuning ?? meta?.guitarTuning);
  const tuningText = formatTuningSummary(resolvedTuning, savedTunings);
  return {
    title,
    artist: meta?.artist?.trim() || undefined,
    subtitle: meta?.subtitle?.trim() || undefined,
    tuning: tuningText,
    guitarTuning: resolvedTuning,
    bpm: track.bpm,
    notes: meta?.notes,
    tracks: [
      {
        name: track.name,
        role: track.role,
        bpm: track.bpm,
        tuning: tuningText,
        guitarTuning: resolvedTuning,
        bars: track.bars,
        rawAscii: track.rawAscii,
      },
    ],
  };
}

/** Converts an entire multi-track `UploadedTabSong` into a single `TabPdfDocument`. */
export function uploadedSongToPdfDocument(
  song: UploadedTabSong,
  savedTunings?: readonly SavedTuning[],
): TabPdfDocument {
  const primaryTuning = normalizeGuitarTuning(song.tracks[0]?.tuning);
  return {
    title: song.title.trim() || 'Untitled Song',
    artist: song.artist.trim() || undefined,
    tuning: formatTuningSummary(primaryTuning, savedTunings),
    guitarTuning: primaryTuning,
    bpm: song.bpm,
    tracks: song.tracks.map((track) => {
      const trackTuning = normalizeGuitarTuning(track.tuning);
      return {
        name: track.name,
        role: track.role,
        bpm: track.bpm,
        tuning: formatTuningSummary(trackTuning, savedTunings),
        guitarTuning: trackTuning,
        bars: track.bars,
        rawAscii: track.rawAscii,
      };
    }),
  };
}

/** Converts a Tab Builder `CustomTabDocument` (single- or multi-track) into a `TabPdfDocument`. */
export function customTabToPdfDocument(
  doc: CustomTabDocument,
  savedTunings?: readonly SavedTuning[],
): TabPdfDocument {
  const docTracks = getDocumentTracks(doc);
  const primaryTuning = normalizeGuitarTuning(docTracks[0]?.tuning ?? doc.tuning);
  const primaryTuningText = formatTuningSummary(primaryTuning, savedTunings);

  if (docTracks.length > 1) {
    return {
      title: doc.title.trim() || 'Untitled Tab',
      artist: doc.artist.trim() || undefined,
      tuning: primaryTuningText,
      guitarTuning: primaryTuning,
      bpm: doc.bpm,
      tracks: docTracks.map((track) => {
        const trackTuning = normalizeGuitarTuning(track.tuning ?? doc.tuning);
        return {
          name: track.name.trim() || formatTrackRoleLabel(track.role),
          role: track.role,
          bpm: doc.bpm,
          tuning: formatTuningSummary(trackTuning, savedTunings),
          guitarTuning: trackTuning,
          bars: track.bars,
        };
      }),
    };
  }

  return {
    title: doc.title.trim() || 'Untitled Tab',
    artist: doc.artist.trim() || undefined,
    tuning: primaryTuningText,
    guitarTuning: primaryTuning,
    bpm: doc.bpm,
    tracks: [
      {
        name: doc.title.trim() || formatTrackRoleLabel(doc.role),
        role: doc.role,
        bpm: doc.bpm,
        tuning: primaryTuningText,
        guitarTuning: primaryTuning,
        bars: doc.bars,
      },
    ],
  };
}

/** Sanitizes song and optional track titles into a safe `.pdf` filename. */
export function buildPdfFilename(title: string, trackName?: string): string {
  const cleanTitle = title.trim();
  const cleanTrack = trackName?.trim() ?? '';
  const includeTrack =
    cleanTrack.length > 0 && cleanTrack.toLowerCase() !== cleanTitle.toLowerCase();
  const combined = includeTrack ? `${cleanTitle} - ${cleanTrack}` : cleanTitle || 'guitar-tab';
  const slug = combined
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 90);
  return `${slug || 'guitar-tab'}.pdf`;
}
