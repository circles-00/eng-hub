const signatures = [
  { type: 'image/png', starts: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/jpeg', starts: [0xff, 0xd8, 0xff] },
  { type: 'image/gif', starts: [...'GIF87a'].map((letter) => letter.charCodeAt(0)) },
  { type: 'image/gif', starts: [...'GIF89a'].map((letter) => letter.charCodeAt(0)) },
] as const;

export type PictureType = (typeof signatures)[number]['type'] | 'image/webp';

/** What a file is by how it begins, whatever it is called. Never one that can hold a script. */
export function pictureType(content: Uint8Array): PictureType | undefined {
  const text = (from: number, to: number) => String.fromCharCode(...content.subarray(from, to));
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  return signatures.find(({ starts }) => starts.every((byte, at) => content[at] === byte))?.type;
}
