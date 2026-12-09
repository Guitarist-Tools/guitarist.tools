import type { TrackJobRecord } from './types';

export const MAX_ARTWORK_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB

const ALLOWED_ARTWORK_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_ARTWORK_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

/**
 * Validates a user-selected cover artwork file before previewing or uploading.
 * Returns a user-facing error message, or `null` when valid.
 */
export function validateArtworkImageFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
): string | null {
  if (file.size <= 0) {
    return 'Selected image file is empty.';
  }
  if (file.size > MAX_ARTWORK_FILE_BYTES) {
    return 'Artwork must be 10 MB or smaller.';
  }
  const mime = (file.type || '').trim().toLowerCase();
  const dotIdx = file.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx + 1).toLowerCase() : '';
  const mimeValid = mime ? ALLOWED_ARTWORK_MIME_TYPES.has(mime) : false;
  const extValid = ext ? ALLOWED_ARTWORK_EXTENSIONS.has(ext) : false;
  if (!mimeValid && !(mime === '' && extValid)) {
    return 'Artwork must be a JPG, PNG, or WebP image.';
  }
  return null;
}

export interface TrackDisplayMetadata {
  readonly title: string;
  readonly artist: string | null;
  readonly album: string | null;
  readonly hasCustomTitle: boolean;
  readonly filename: string;
}

export interface TrackMetadataFormDefaults {
  readonly songTitle: string;
  readonly artist: string;
  readonly album: string;
}

function stripAudioExtension(filename: string): string {
  return filename.replace(/\.(mp3|mp4|wav|m4a|flac|ogg|oga|opus|aac|webm|mov)$/i, '').trim();
}

/**
 * Resolves display metadata for a track: prefers user-edited `song_title` / `artist` / `album`,
 * falling back cleanly to `original_filename` when unset.
 */
export function getTrackDisplayMetadata(job: TrackJobRecord): TrackDisplayMetadata {
  const customTitle = job.song_title?.trim() || null;
  const artist = job.artist?.trim() || null;
  const album = job.album?.trim() || null;
  return {
    title: customTitle ?? job.original_filename,
    artist,
    album,
    hasCustomTitle: customTitle !== null,
    filename: job.original_filename,
  };
}

/**
 * Pre-fills the Edit Metadata modal form using saved metadata when present, or gently
 * parsing `"Artist - Song Title.ext"` filenames as helpful initial suggestions.
 */
export function getInitialMetadataFormValues(job: TrackJobRecord): TrackMetadataFormDefaults {
  const savedTitle = job.song_title?.trim() ?? '';
  const savedArtist = job.artist?.trim() ?? '';
  const savedAlbum = job.album?.trim() ?? '';

  if (savedTitle || savedArtist) {
    return {
      songTitle: savedTitle || stripAudioExtension(job.original_filename),
      artist: savedArtist,
      album: savedAlbum,
    };
  }

  const stem = stripAudioExtension(job.original_filename);
  const splitMatch = stem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (splitMatch) {
    return {
      artist: splitMatch[1]!.trim(),
      songTitle: splitMatch[2]!.trim(),
      album: savedAlbum,
    };
  }

  return {
    songTitle: stem || job.original_filename,
    artist: '',
    album: savedAlbum,
  };
}
