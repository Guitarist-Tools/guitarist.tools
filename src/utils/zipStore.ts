export interface ZipStoreEntry {
  /** UTF-8 relative path inside the archive (forward slashes). */
  readonly name: string;
  readonly data: Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** Computes standard IEEE 802.3 CRC-32 checksum used by PKZIP archives. */
export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const idx = (crc ^ bytes[i]!) & 0xff;
    crc = (CRC32_TABLE[idx]! ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const UTF8_ENCODER = new TextEncoder();

const MAX_ZIP32_ENTRIES = 0xffff;
const MAX_ZIP32_NAME_BYTES = 0xffff;
const MAX_ZIP32_SIZE = 0xffffffff;

function sanitizeZipPath(name: string): string {
  const cleaned = name
    .replace(/\0/g, '')
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:\/?/, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
  if (!cleaned) {
    throw new Error(`Invalid ZIP entry path: "${name}"`);
  }
  return cleaned;
}

/**
 * Builds an uncompressed (STORE, method 0) PKZIP archive with UTF-8 filenames and IEEE CRC-32.
 * Zero dependencies; runs identically across desktop, mobile, and browser runtimes.
 */
export function createStoreZip(entries: readonly ZipStoreEntry[]): Uint8Array {
  if (entries.length > MAX_ZIP32_ENTRIES) {
    throw new Error(`ZIP32 archive supports at most ${MAX_ZIP32_ENTRIES} entries.`);
  }
  const prepared = entries.map((entry) => {
    const nameBytes = UTF8_ENCODER.encode(sanitizeZipPath(entry.name));
    if (nameBytes.length > MAX_ZIP32_NAME_BYTES) {
      throw new Error(`ZIP entry name exceeds ${MAX_ZIP32_NAME_BYTES} UTF-8 bytes.`);
    }
    if (entry.data.length > MAX_ZIP32_SIZE) {
      throw new Error(`ZIP entry payload exceeds 4 GiB ZIP32 limit.`);
    }
    const crc = computeCrc32(entry.data);
    return { nameBytes, data: entry.data, crc };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.data.length;
    centralSize += 46 + item.nameBytes.length;
  }
  const totalSize = localSize + centralSize + 22;
  if (totalSize > MAX_ZIP32_SIZE) {
    throw new Error('ZIP32 archive exceeds 4 GiB size limit.');
  }
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  const offsets: number[] = [];
  let cursor = 0;

  // Local file headers + payloads
  for (const item of prepared) {
    offsets.push(cursor);
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // General purpose flag: UTF-8 filename
    view.setUint16(cursor + 8, 0, true); // Compression method: STORE
    view.setUint16(cursor + 10, 0, true); // Mod time
    view.setUint16(cursor + 12, 0x5421, true); // Mod date (2022-01-01)
    view.setUint32(cursor + 14, item.crc, true);
    view.setUint32(cursor + 18, item.data.length, true); // Compressed size
    view.setUint32(cursor + 22, item.data.length, true); // Uncompressed size
    view.setUint16(cursor + 26, item.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // Extra field length
    out.set(item.nameBytes, cursor + 30);
    cursor += 30 + item.nameBytes.length;
    out.set(item.data, cursor);
    cursor += item.data.length;
  }

  // Central directory headers
  const centralStart = cursor;
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i]!;
    view.setUint32(cursor, 0x02014b50, true); // Central directory signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename
    view.setUint16(cursor + 10, 0, true); // STORE
    view.setUint16(cursor + 12, 0, true); // Mod time
    view.setUint16(cursor + 14, 0x5421, true); // Mod date
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.data.length, true);
    view.setUint32(cursor + 24, item.data.length, true);
    view.setUint16(cursor + 28, item.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // Extra field length
    view.setUint16(cursor + 32, 0, true); // File comment length
    view.setUint16(cursor + 34, 0, true); // Disk number start
    view.setUint16(cursor + 36, 0, true); // Internal file attributes
    view.setUint32(cursor + 38, 0, true); // External file attributes
    view.setUint32(cursor + 42, offsets[i]!, true); // Local header offset
    out.set(item.nameBytes, cursor + 46);
    cursor += 46 + item.nameBytes.length;
  }

  const actualCentralSize = cursor - centralStart;
  // End of central directory record
  view.setUint32(cursor, 0x06054b50, true);
  view.setUint16(cursor + 4, 0, true); // Disk number
  view.setUint16(cursor + 6, 0, true); // Disk where central dir starts
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, actualCentralSize, true);
  view.setUint32(cursor + 16, centralStart, true);
  view.setUint16(cursor + 20, 0, true); // Comment length

  return out;
}
