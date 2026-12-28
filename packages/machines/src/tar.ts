import type { FolderFile } from '@eng/core';

const blockSize = 512;
const maxMetadataBytes = 65_536;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Writes an uncompressed POSIX ustar archive, adding a PAX extended header whenever a path is
 * non-ASCII or too long for a plain ustar header.
 */
export function packTar(files: readonly FolderFile[]): Uint8Array<ArrayBuffer> {
  const blocks: Uint8Array[] = [];
  for (const [index, { path, content }] of files.entries()) {
    const pathBytes = encoder.encode(path);
    const needsPax =
      pathBytes.length > 100 ||
      pathBytes.some((byte) => byte >= 0x80) ||
      content.length > 0o77777777777;
    if (needsPax) {
      const records = [paxRecord('path', path)];
      if (content.length > 0o77777777777) records.push(paxRecord('size', String(content.length)));
      const paxPayload = concatBytes(records);
      blocks.push(makeHeader(`PaxHeader/${index}`, paxPayload.length, 0o644, 0x78));
      blocks.push(padToBlock(paxPayload));
    }
    const headerName = needsPax ? `file-${index}` : path;
    const headerSize = content.length > 0o77777777777 ? 0 : content.length;
    blocks.push(makeHeader(headerName, headerSize, 0o600, 0x30));
    if (content.length > 0) blocks.push(padToBlock(content));
  }
  // Two zero blocks mark the end of a tar stream.
  blocks.push(new Uint8Array(blockSize * 2));
  return concatBytes(blocks);
}

export type UnpackResult =
  { ok: true; files: FolderFile[] } | { ok: false; problem: 'invalid' | 'too_much_output' };

/**
 * Reads an uncompressed tar stream directly, enforcing file and byte limits before allocating
 * entry payloads. Compressed or malformed streams are rejected at the first header.
 */
export function unpackTar(
  archive: Uint8Array,
  limits: { files: number; bytes: number },
  isInside: (path: string) => boolean,
): UnpackResult {
  if (archive.length < blockSize || archive.length % blockSize !== 0) {
    return { ok: false, problem: 'invalid' };
  }
  const files: FolderFile[] = [];
  let totalBytes = 0;
  let offset = 0;
  let paxPath: string | undefined;
  let paxSize: number | undefined;
  let gnuLongName: string | undefined;

  while (offset + blockSize <= archive.length) {
    const header = archive.subarray(offset, offset + blockSize);
    if (isZeroBlock(header)) return { ok: true, files };
    if (!hasValidChecksum(header)) return { ok: false, problem: 'invalid' };

    const rawSize = parseSize(header.subarray(124, 136));
    if (rawSize === undefined) return { ok: false, problem: 'invalid' };
    const typeFlag = header[156] ?? 0;
    const isMetadata =
      typeFlag === 0x78 || typeFlag === 0x67 || typeFlag === 0x4c || typeFlag === 0x4b;
    const size = !isMetadata && paxSize !== undefined ? paxSize : rawSize;
    const dataStart = offset + blockSize;
    const dataEnd = dataStart + size;
    const padded = Math.ceil(size / blockSize) * blockSize;
    const nextOffset = dataStart + padded;
    if (dataEnd > archive.length || nextOffset > archive.length) {
      return { ok: false, problem: 'invalid' };
    }

    if (isMetadata) {
      if (size > maxMetadataBytes) return { ok: false, problem: 'too_much_output' };
      const payload = archive.subarray(dataStart, dataEnd);
      if (typeFlag === 0x78) {
        const parsed = parsePax(payload);
        if (!parsed) return { ok: false, problem: 'invalid' };
        if (parsed.path !== undefined) paxPath = parsed.path;
        if (parsed.size !== undefined) paxSize = parsed.size;
      } else if (typeFlag === 0x4c) {
        gnuLongName = decoder.decode(payload).replace(/\0+$/, '');
      }
      offset = nextOffset;
      continue;
    }

    const rawPath = paxPath ?? gnuLongName ?? ustarPath(header);
    paxPath = undefined;
    paxSize = undefined;
    gnuLongName = undefined;

    if (typeFlag === 0x30 || typeFlag === 0x00) {
      const path = rawPath.replace(/^\.\//, '');
      if (!isInside(path)) return { ok: false, problem: 'invalid' };
      if (files.length + 1 > limits.files || totalBytes + size > limits.bytes) {
        return { ok: false, problem: 'too_much_output' };
      }
      totalBytes += size;
      files.push({ path, content: archive.slice(dataStart, dataEnd) });
    }
    offset = nextOffset;
  }

  return { ok: true, files };
}

function makeHeader(name: string, size: number, mode: number, typeFlag: number): Uint8Array {
  const header = new Uint8Array(blockSize);
  header.set(encoder.encode(name), 0);
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = typeFlag;
  header.set(encoder.encode('ustar\0'), 257);
  header.set(encoder.encode('00'), 263);

  let sum = 0;
  for (const byte of header) sum += byte;
  const check = `${sum.toString(8).padStart(6, '0')}\0 `;
  header.set(encoder.encode(check), 148);
  return header;
}

function writeOctal(header: Uint8Array, offset: number, width: number, value: number): void {
  const digits = value.toString(8).padStart(width - 1, '0');
  header.set(encoder.encode(`${digits}\0`), offset);
}

function paxRecord(key: string, value: string): Uint8Array {
  const tail = encoder.encode(` ${key}=${value}\n`);
  let length = tail.length + 1;
  while (String(length).length + tail.length !== length) {
    length = String(length).length + tail.length;
  }
  const prefix = encoder.encode(String(length));
  const record = new Uint8Array(length);
  record.set(prefix, 0);
  record.set(tail, prefix.length);
  return record;
}

function padToBlock(data: Uint8Array): Uint8Array {
  const remainder = data.length % blockSize;
  if (remainder === 0) return data;
  const padded = new Uint8Array(data.length + (blockSize - remainder));
  padded.set(data, 0);
  return padded;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function isZeroBlock(block: Uint8Array): boolean {
  for (const byte of block) {
    if (byte !== 0) return false;
  }
  return true;
}

function hasValidChecksum(header: Uint8Array): boolean {
  const stored = parseOctal(header.subarray(148, 156));
  if (stored === undefined) return false;
  let unsignedSum = 0;
  let signedSum = 0;
  for (let i = 0; i < blockSize; i += 1) {
    const byte = i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
    unsignedSum += byte;
    signedSum += byte > 127 ? byte - 256 : byte;
  }
  return stored === unsignedSum || stored === signedSum;
}

function parseSize(field: Uint8Array): number | undefined {
  const first = field[0] ?? 0;
  // GNU/POSIX base-256 encoding for large sizes; negative sizes are rejected.
  if ((first & 0x80) !== 0) {
    if (first === 0xff) return undefined;
    let value = first & 0x7f;
    for (let i = 1; i < field.length; i += 1) {
      value = value * 256 + (field[i] ?? 0);
      if (!Number.isSafeInteger(value)) return undefined;
    }
    return value;
  }
  return parseOctal(field);
}

function parseOctal(field: Uint8Array): number | undefined {
  const text = decoder.decode(field).replaceAll('\0', ' ').trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) return undefined;
  const value = Number.parseInt(text, 8);
  return Number.isSafeInteger(value) ? value : undefined;
}

function ustarPath(header: Uint8Array): string {
  const name = readCString(header.subarray(0, 100));
  const magic = readCString(header.subarray(257, 263));
  if (magic.startsWith('ustar')) {
    const prefix = readCString(header.subarray(345, 500));
    if (prefix) return `${prefix}/${name}`;
  }
  return name;
}

function readCString(bytes: Uint8Array): string {
  const zero = bytes.indexOf(0);
  return decoder.decode(zero === -1 ? bytes : bytes.subarray(0, zero));
}

function parsePax(
  data: Uint8Array,
): { path: string | undefined; size: number | undefined } | undefined {
  let pos = 0;
  let path: string | undefined;
  let size: number | undefined;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    if (space <= pos) return undefined;
    const lenText = decoder.decode(data.subarray(pos, space));
    if (!/^[1-9]\d*$/.test(lenText)) return undefined;
    const len = Number(lenText);
    const end = pos + len;
    if (!Number.isSafeInteger(len) || end > data.length || data[end - 1] !== 0x0a) {
      return undefined;
    }
    const eq = data.indexOf(0x3d, space + 1);
    if (eq <= space + 1 || eq >= end - 1) return undefined;
    const key = decoder.decode(data.subarray(space + 1, eq));
    const value = decoder.decode(data.subarray(eq + 1, end - 1));
    if (key === 'path') path = value;
    else if (key === 'size') {
      if (!/^\d+$/.test(value)) return undefined;
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed)) return undefined;
      size = parsed;
    }
    pos = end;
  }
  return { path, size };
}
