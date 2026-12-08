import { describe, expect, it } from 'vitest';
import {
  extractFileNameFromPath,
  extractLowerExtension,
  hasAcceptedExtension,
  inferMimeTypeFromFileName,
  normalizeDroppedFileBytes,
  pickMatchingDroppedPath,
} from './useTauriFileDrop';

describe('useTauriFileDrop helpers', () => {
  it('extracts filenames cleanly from Linux, macOS, Windows, and file:// paths', () => {
    expect(extractFileNameFromPath('/home/alice/Music/Master of Puppets.flac')).toBe(
      'Master of Puppets.flac',
    );
    expect(extractFileNameFromPath('file://localhost/home/alice/riff.mp3')).toBe('riff.mp3');
    expect(extractFileNameFromPath('C:\\Users\\alice\\Songs\\solo.MP3')).toBe('solo.MP3');
  });

  it('normalizes extensions and infers audio and tab MIME types', () => {
    expect(extractLowerExtension('track.FLAC')).toBe('.flac');
    expect(extractLowerExtension('no-extension')).toBe('');
    expect(extractLowerExtension('.hidden')).toBe('');
    expect(inferMimeTypeFromFileName('song.mp3')).toBe('audio/mpeg');
    expect(inferMimeTypeFromFileName('song.FLAC')).toBe('audio/flac');
    expect(inferMimeTypeFromFileName('tab.pdf')).toBe('application/pdf');
    expect(hasAcceptedExtension('/home/user/test.FLAC', ['.mp3', '.flac'])).toBe(true);
    expect(hasAcceptedExtension('/home/user/notes.txt', ['.mp3', '.flac'])).toBe(false);
  });

  it('picks the first matching audio path and reports rejected filename otherwise', () => {
    const audioExts = ['.mp3', '.wav', '.flac'];
    expect(
      pickMatchingDroppedPath(
        ['/home/user/cover.jpg', '/home/user/01 - Track.FLAC'],
        audioExts,
      ),
    ).toEqual({
      matched: '/home/user/01 - Track.FLAC',
      rejectedName: null,
    });

    expect(pickMatchingDroppedPath(['/home/user/lyrics.txt'], audioExts)).toEqual({
      matched: null,
      rejectedName: 'lyrics.txt',
    });

    expect(pickMatchingDroppedPath([], audioExts)).toEqual({
      matched: null,
      rejectedName: null,
    });
  });

  it('normalizes ArrayBuffer, Uint8Array, and numeric byte array IPC responses', () => {
    const ab = new Uint8Array([1, 2, 3, 4]).buffer;
    expect(Array.from(normalizeDroppedFileBytes(ab) ?? [])).toEqual([1, 2, 3, 4]);
    expect(Array.from(normalizeDroppedFileBytes(new Uint8Array([5, 6])) ?? [])).toEqual([5, 6]);
    expect(Array.from(normalizeDroppedFileBytes([7, 8, 9]) ?? [])).toEqual([7, 8, 9]);
    expect(normalizeDroppedFileBytes('invalid')).toBeNull();
  });
});
