import type { ChangeRef, ForgeResult } from '@eng/core';
import { z } from 'zod';
import { failed, type Http, shorten } from '../http';

const pageSize = 100;
const mostPages = 50;

export function changePath({ repository, number }: ChangeRef): string {
  return `/api/v4/projects/${encodeURIComponent(repository)}/merge_requests/${number}`;
}

/** Reads a REST list to its end. */
export async function readEveryPage<Item extends z.ZodType>(
  http: Http,
  item: Item,
  path: string,
  query: Record<string, string> = {},
): Promise<ForgeResult<z.output<Item>[]>> {
  const items: z.output<Item>[] = [];
  for (let page = 1; page <= mostPages; page += 1) {
    const answer = await http.read(z.array(item), {
      path,
      query: { ...query, per_page: String(pageSize), page: String(page) },
    });
    if (!answer.ok) return answer;
    const { value, headers } = answer.value;
    items.push(...value);
    // GitLab may leave the header out. A full page then means there may be more.
    const next = headers.get('x-next-page');
    if (next === '' || (next === null && value.length < pageSize)) break;
  }
  return { ok: true, value: items };
}

/** Asks GitLab's GraphQL API. Whatever the token may not read is null, without an error. */
export async function askGitlab<Schema extends z.ZodType>(
  http: Http,
  data: Schema,
  query: string,
  variables: Record<string, unknown>,
): Promise<ForgeResult<z.output<Schema>>> {
  const answer = await http.read(
    z.object({
      data: z.unknown().optional(),
      errors: z.array(z.object({ message: z.string() })).optional(),
    }),
    { method: 'POST', path: '/api/graphql', json: { query, variables } },
  );
  if (!answer.ok) return answer;
  const { value } = answer.value;
  const [error] = value.errors ?? [];
  if (error) return failed('refused', `${http.service} refused this: ${shorten(error.message)}`);
  const parsed = data.safeParse(value.data);
  if (parsed.success) return { ok: true, value: parsed.data };
  const where = parsed.error.issues[0]?.path.join('.') || 'the answer';
  return failed('unexpected', `${http.service} sent something the hub does not know (${where}).`);
}
