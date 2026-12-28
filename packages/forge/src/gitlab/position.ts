import type { CommentToPost, PostedLine, ReviewToPost } from '@eng/core';
import { z } from 'zod';

const rangeEndSchema = z.object({
  type: z.string().nullish(),
  old_line: z.number().nullish(),
  new_line: z.number().nullish(),
});

export const positionSchema = z.object({
  head_sha: z.string().nullish(),
  position_type: z.string().nullish(),
  old_path: z.string().nullish(),
  new_path: z.string().nullish(),
  old_line: z.number().nullish(),
  new_line: z.number().nullish(),
  line_range: z.object({ start: rangeEndSchema, end: rangeEndSchema }).nullish(),
});

export type Position = z.infer<typeof positionSchema>;

/** GitLab wants both numbers for an unchanged line, and only its own for any other. */
export function toPosition(
  { place }: CommentToPost,
  { base, start, head }: ReviewToPost['commits'],
) {
  if (place.kind === 'change') return undefined;
  const common = {
    base_sha: base,
    start_sha: start,
    head_sha: head,
    old_path: place.oldPath,
    new_path: place.path,
  };
  if (place.kind === 'file') return { ...common, position_type: 'file' };
  const isRange = place.start[place.side] !== place.end[place.side];
  return {
    ...common,
    position_type: 'text',
    ...numbersOf(place.end),
    ...(isRange
      ? {
          line_range: {
            start: rangeEnd(place.path, place.start),
            end: rangeEnd(place.path, place.end),
          },
        }
      : {}),
  };
}

function numbersOf(line: PostedLine): { old_line?: number; new_line?: number } {
  return {
    ...(line.kind === 'added' ? {} : { old_line: line.old }),
    ...(line.kind === 'removed' ? {} : { new_line: line.new }),
  };
}

function rangeEnd(path: string, line: PostedLine) {
  const types = { added: 'new', removed: 'old', same: undefined };
  const type = types[line.kind];
  const file = new Bun.CryptoHasher('sha1').update(path).digest('hex');
  return {
    line_code: `${file}_${line.old}_${line.new}`,
    ...(type ? { type } : {}),
    ...numbersOf(line),
  };
}

/** The same for two comments with the same text in the same place, however GitLab wrote it down. */
export function identityOf(body: string, position: Position | null | undefined): string {
  const place =
    !position?.position_type || !position.new_path
      ? null
      : [
          position.position_type,
          position.new_path,
          position.old_line ?? null,
          position.new_line ?? null,
          startOf(position),
        ];
  return JSON.stringify([normalise(body), place]);
}

/** GitLab may give a comment on one line a range as well. */
function startOf({ line_range: range, old_line, new_line }: Position) {
  if (!range) return null;
  const start = [range.start.old_line ?? null, range.start.new_line ?? null];
  return start[0] === (old_line ?? null) && start[1] === (new_line ?? null) ? null : start;
}

/** What GitLab's documentation says it does to every text it saves. */
function normalise(body: string): string {
  return body.replaceAll('\r', '').trimEnd();
}
