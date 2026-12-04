import { describe, expect, it } from 'vitest';
import { getInitialMetadataFormValues, getTrackDisplayMetadata } from './trackMetadata';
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
});
