const imageExtension = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const maxPreviews = 60;

const previews = new Map<string, string>();
const byName = new Map<string, string>();

const basenameOf = (path: string) => path.split('/').at(-1) ?? path;

export const isImagePath = (path: string) => imageExtension.test(path.trim());

export const isImageFile = (file: File) => file.type.startsWith('image/') || isImagePath(file.name);

export function rememberPreview(path: string, dataUrl: string) {
  if (previews.size >= maxPreviews) {
    const oldest = previews.keys().next().value;
    if (oldest !== undefined) previews.delete(oldest);
  }
  previews.set(path, dataUrl);
  byName.set(basenameOf(path), dataUrl);
}

export function previewOf(path: string): string | undefined {
  return previews.get(path) ?? byName.get(basenameOf(path));
}

const extensionForType: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

/** Extracts pasted files from a clipboard event, naming unnamed screenshots cleanly. */
export function clipboardFiles(data: DataTransfer | null, now = Date.now()): File[] {
  if (!data) return [];
  const raw: File[] = [];
  if (data.items && data.items.length > 0) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) raw.push(file);
    }
  } else if (data.files && data.files.length > 0) {
    raw.push(...Array.from(data.files));
  }
  return raw.map((file, index) => {
    if (file.name && file.name !== 'image.png') return file;
    const ext = extensionForType[file.type] ?? 'png';
    const suffix = raw.length > 1 ? `-${index + 1}` : '';
    return new File([file], `pasted-image-${now}${suffix}.${ext}`, {
      type: file.type || 'image/png',
    });
  });
}

/** Splits a user prompt into its main text and any `Attached:\n...` file lines. */
export function splitPromptAttachments(text: string): { body: string; attachments: string[] } {
  const marker = /(?:^|\n\n)Attached:\n([\s\S]+)$/;
  const match = marker.exec(text);
  if (!match) return { body: text, attachments: [] };
  const body = text.slice(0, match.index).trimEnd();
  const attachments = (match[1] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return { body, attachments };
}
