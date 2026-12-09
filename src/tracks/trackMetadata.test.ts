import { describe, expect, it } from 'vitest';
import {
  getInitialMetadataFormValues,
  getTrackDisplayMetadata,
  MAX_ARTWORK_FILE_BYTES,
  validateArtworkImageFile,
} from './trackMetadata';
import type { TrackJobRecord } from './types';

function makeJob(overrides: Partial<TrackJobRecord> = {}): TrackJobRecord {
  return {
    id: 'job-1',
    original_filename: 'Iron Maiden - The Trooper.mp3',
    mode: 'ultra_roformer',
    output_format: 'mp3',
    split_guitar: true,
    status: 'completed',
    progress: 100,
    stage_message: 'Completed',
    duration_seconds: 251,
    created_at: '2026-11-30T10:00:00Z',
    updated_at: '2026-11-30T10:02:00Z',
    error_message: null,
    stems: [],
    ...overrides,
  };
}

describe('trackMetadata', () => {
  it('prefers saved custom song title, artist, and album over original filename', () => {
    const meta = getTrackDisplayMetadata(
      makeJob({
        song_title: 'The Trooper (2015 Remaster)',
        artist: 'Iron Maiden',
        album: 'Piece of Mind',
      }),
    );
    expect(meta).toEqual({
      title: 'The Trooper (2015 Remaster)',
      artist: 'Iron Maiden',
      album: 'Piece of Mind',
      hasCustomTitle: true,
      filename: 'Iron Maiden - The Trooper.mp3',
    });
  });

  it('falls back to original filename when no custom title is saved', () => {
    const meta = getTrackDisplayMetadata(makeJob());
    expect(meta.title).toBe('Iron Maiden - The Trooper.mp3');
    expect(meta.artist).toBeNull();
    expect(meta.hasCustomTitle).toBe(false);
  });

  it('pre-fills Edit Metadata form by parsing Artist - Song filenames when unedited', () => {
    expect(getInitialMetadataFormValues(makeJob())).toEqual({
      artist: 'Iron Maiden',
      songTitle: 'The Trooper',
      album: '',
    });

    expect(
      getInitialMetadataFormValues(makeJob({ original_filename: 'solo_take_04.wav' })),
    ).toEqual({
      artist: '',
      songTitle: 'solo_take_04',
      album: '',
    });

    for (const filename of [
      'Metallica - Orion.flac',
      'Metallica - Orion.ogg',
      'Metallica - Orion.oga',
      'Metallica - Orion.opus',
    ]) {
      expect(getInitialMetadataFormValues(makeJob({ original_filename: filename }))).toEqual({
        artist: 'Metallica',
        songTitle: 'Orion',
        album: '',
      });
    }
  });

  it('validates user-selected cover artwork files cleanly', () => {
    expect(validateArtworkImageFile({ name: 'cover.jpg', type: 'image/jpeg', size: 1024 })).toBeNull();
    expect(validateArtworkImageFile({ name: 'cover.png', type: 'image/png', size: 2048 })).toBeNull();
    expect(validateArtworkImageFile({ name: 'cover.webp', type: 'image/webp', size: 4096 })).toBeNull();
    // Extension fallback when OS picker omits MIME type
    expect(validateArtworkImageFile({ name: 'cover.PNG', type: '', size: 1024 })).toBeNull();

    expect(validateArtworkImageFile({ name: 'empty.jpg', type: 'image/jpeg', size: 0 })).toMatch(/empty/i);
    expect(
      validateArtworkImageFile({
        name: 'huge.png',
        type: 'image/png',
        size: MAX_ARTWORK_FILE_BYTES + 1,
      }),
    ).toMatch(/10 MB/i);
    expect(
      validateArtworkImageFile({ name: 'vector.svg', type: 'image/svg+xml', size: 512 }),
    ).toMatch(/JPG, PNG, or WebP/i);
    expect(
      validateArtworkImageFile({ name: 'anim.gif', type: 'image/gif', size: 512 }),
    ).toMatch(/JPG, PNG, or WebP/i);
  });
});
