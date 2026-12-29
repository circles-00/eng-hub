import type { ChangeRef, Forge, ForgeChange, ForgeFile, ForgeResult, ForgeThread } from '@eng/core';
import { z } from 'zod';
import { createHttp } from '../http';
import { changeFields, changeSchema, readNodes, toForgeChange, utc } from './changes';
import { askGithub } from './graphql';
import { postGithubReview, stopGithubReview } from './post-review';

const pageSize = 50;
/** GitHub's search never gives more than 1,000 results, and no list here needs more. */
const mostPages = 20;
const mostFiles = 3_000;
const newestCommits = 100;
const emptyBlob = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';

const pageInfoSchema = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });

interface Options {
  token: string;
  /** Only tests use another one. */
  baseUrl?: string;
  /** Between requests that write, as GitHub asks for. */
  pauseMs?: number;
}

export function createGithub({
  token,
  baseUrl = 'https://api.github.com',
  pauseMs = 1_000,
}: Options): Forge {
  const http = createHttp({
    baseUrl,
    service: 'GitHub',
    headers: { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  let me: string | undefined;

  async function whoAmI(): Promise<ForgeResult<string>> {
    if (me) return { ok: true, value: me };
    const schema = z.object({ viewer: z.object({ login: z.string() }) });
    const answer = await askGithub(http, schema, '{ viewer { login } }', {});
    if (!answer.ok) return answer;
    me = answer.value.data.viewer.login;
    return { ok: true, value: me };
  }

  async function search(filter: string, isRequested = false): Promise<ForgeResult<ForgeChange[]>> {
    const login = await whoAmI();
    if (!login.ok) return login;
    const page = z.object({
      search: z.object({
        pageInfo: pageInfoSchema,
        nodes: z.array(changeSchema.nullable()),
      }),
    });
    return everyPage(async (after) => {
      const answer = await askGithub(
        http,
        page,
        `query($q: String!, $me: String!, $after: String) {
          search(type: ISSUE, query: $q, first: ${pageSize}, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { ...ChangeFields }
          }
        }
        ${changeFields}`,
        { q: `is:pr is:open archived:false ${filter}`, me: login.value, after },
      );
      if (!answer.ok) return answer;
      const { data, errors } = answer.value;
      const context = { me: login.value, isRequested };
      const items = readNodes(data.search.nodes, 'search.nodes', errors, context);
      return { ok: true, value: { items, pageInfo: data.search.pageInfo } };
    });
  }

  async function readFiles(ref: ChangeRef): Promise<ForgeResult<ForgeFile[]>> {
    const files: ForgeFile[] = [];
    for (let page = 1; files.length < mostFiles; page += 1) {
      const answer = await http.read(z.array(fileSchema), {
        path: `/repos/${ref.repository}/pulls/${ref.number}/files`,
        query: { per_page: '100', page: String(page) },
      });
      if (!answer.ok) return answer;
      files.push(...answer.value.value.map(toForgeFile));
      if (!answer.value.headers.get('link')?.includes('rel="next"')) break;
    }
    return { ok: true, value: files };
  }

  /** Reads one of the lists of a pull request to its end. */
  function readList<Node extends z.ZodType>(ref: ChangeRef, list: string, node: Node) {
    const [name, ...fields] = list.split(' ');
    const page = z.object({
      repository: z.object({
        pullRequest: z.object({
          list: z.object({ pageInfo: pageInfoSchema, nodes: z.array(node.nullable()) }),
        }),
      }),
    });
    return everyPage<z.output<Node>>(async (after) => {
      const answer = await askGithub(
        http,
        page,
        `query($owner: String!, $name: String!, $number: Int!, $after: String) {
          repository(owner: $owner, name: $name) {
            pullRequest(number: $number) {
              list: ${name}(first: ${pageSize}, after: $after) {
                pageInfo { hasNextPage endCursor }
                nodes { ${fields.join(' ')} }
              }
            }
          }
        }`,
        { ...partsOf(ref.repository), number: ref.number, after },
      );
      if (!answer.ok) return answer;
      const { pageInfo, nodes } = answer.value.data.repository.pullRequest.list;
      return { ok: true, value: { items: nodes.filter((item) => item !== null), pageInfo } };
    });
  }

  return {
    name: 'github',
    whoAmI,

    async listRepositories(owner) {
      const names: string[] = [];
      const schema = z.array(z.object({ full_name: z.string(), archived: z.boolean() }));
      for (let page = 1; page <= mostPages; page += 1) {
        const answer = await http.read(schema, {
          path: owner ? `/orgs/${encodeURIComponent(owner)}/repos` : '/user/repos',
          query: { sort: 'pushed', per_page: '100', page: String(page) },
        });
        if (!answer.ok) return answer;
        const { value, headers } = answer.value;
        names.push(...value.filter(({ archived }) => !archived).map((each) => each.full_name));
        if (!headers.get('link')?.includes('rel="next"')) break;
      }
      return { ok: true, value: names };
    },

    async findRepository(repository) {
      const schema = z.object({
        repository: z.object({
          nameWithOwner: z.string(),
          url: z.string(),
          // Null while the repository is empty.
          defaultBranchRef: z.object({ name: z.string() }).nullable(),
        }),
      });
      const answer = await askGithub(
        http,
        schema,
        `query($owner: String!, $name: String!) {
          repository(owner: $owner, name: $name) { nameWithOwner url defaultBranchRef { name } }
        }`,
        partsOf(repository),
      );
      if (!answer.ok) return answer;
      const found = answer.value.data.repository;
      return {
        ok: true,
        value: {
          repository: found.nameWithOwner,
          url: found.url,
          defaultBranch: found.defaultBranchRef?.name ?? 'main',
        },
      };
    },

    async listToReview() {
      // Requests to the user's teams are included. A request disappears once the user has reviewed,
      // so reviewed changes need a search of their own.
      const requested = await search('review-requested:@me', true);
      if (!requested.ok) return requested;
      const reviewed = await search('reviewed-by:@me -author:@me');
      if (!reviewed.ok) return reviewed;
      const known = new Set(requested.value.map(({ url }) => url));
      return {
        ok: true,
        value: [...requested.value, ...reviewed.value.filter(({ url }) => !known.has(url))],
      };
    },

    listMine: () => search('author:@me'),

    async listOpen(repository) {
      const login = await whoAmI();
      if (!login.ok) return login;
      const schema = z.object({
        repository: z.object({
          pullRequests: z.object({
            pageInfo: pageInfoSchema,
            nodes: z.array(changeSchema.nullable()),
          }),
        }),
      });
      return everyPage(async (after) => {
        const answer = await askGithub(
          http,
          schema,
          `query($owner: String!, $name: String!, $me: String!, $after: String) {
            repository(owner: $owner, name: $name) {
              pullRequests(states: [OPEN], first: ${pageSize}, after: $after) {
                pageInfo { hasNextPage endCursor }
                nodes { ...ChangeFields }
              }
            }
          }
          ${changeFields}`,
          { ...partsOf(repository), me: login.value, after },
        );
        if (!answer.ok) return answer;
        const { data, errors } = answer.value;
        const { nodes, pageInfo } = data.repository.pullRequests;
        const path = 'repository.pullRequests.nodes';
        return {
          ok: true,
          value: { items: readNodes(nodes, path, errors, { me: login.value }), pageInfo },
        };
      });
    },

    async readChange(ref) {
      const login = await whoAmI();
      if (!login.ok) return login;
      const schema = z.object({
        repository: z.object({
          pullRequest: changeSchema.extend({
            body: z.string(),
            state: z.string(),
            baseRefOid: z.string(),
          }),
        }),
      });
      const answer = await askGithub(
        http,
        schema,
        `query($owner: String!, $name: String!, $number: Int!, $me: String!) {
          repository(owner: $owner, name: $name) {
            pullRequest(number: $number) { ...ChangeFields body state baseRefOid }
          }
        }
        ${changeFields}`,
        { ...partsOf(ref.repository), number: ref.number, me: login.value },
      );
      if (!answer.ok) return answer;
      const { data, errors } = answer.value;
      const change = data.repository.pullRequest;
      const checksRefused = errors.some(({ path }) => path?.at(-1) === 'statusCheckRollup');
      return {
        ok: true,
        value: {
          ...toForgeChange(change, { me: login.value, checksRefused }),
          description: change.body,
          open: change.state === 'OPEN',
          baseCommit: change.baseRefOid,
          startCommit: change.baseRefOid,
        },
      };
    },

    async readDiff(ref) {
      const files = await readFiles(ref);
      if (!files.ok) return files;
      return {
        ok: true,
        value: { files: files.value, complete: files.value.length < mostFiles },
      };
    },

    async readThreads(ref) {
      const threads = await readList(ref, threadFields, threadSchema);
      if (!threads.ok) return threads;
      const reviews = await readList(ref, `reviews ${commentFields} state`, reviewSchema);
      if (!reviews.ok) return reviews;
      const comments = await readList(ref, `comments ${commentFields}`, commentSchema);
      if (!comments.ok) return comments;

      const onChange = [
        ...reviews.value.filter(({ state, body }) => state !== 'PENDING' && body !== ''),
        ...comments.value,
      ]
        .map(toComment)
        .sort((a, b) => a.at.localeCompare(b.at));
      return {
        ok: true,
        value: [
          ...threads.value.flatMap(toThread),
          ...onChange.map((comment) => ({
            id: comment.id,
            place: { kind: 'change' } as const,
            outdated: false,
            resolved: false,
            comments: [comment],
          })),
        ],
      };
    },

    async readCommits(ref) {
      const schema = z.object({
        repository: z.object({
          pullRequest: z.object({ commits: z.object({ nodes: z.array(commitSchema.nullable()) }) }),
        }),
      });
      const answer = await askGithub(
        http,
        schema,
        `query($owner: String!, $name: String!, $number: Int!) {
          repository(owner: $owner, name: $name) {
            pullRequest(number: $number) {
              commits(last: ${newestCommits}) {
                nodes { commit { messageHeadline authoredDate parents(first: 1) { totalCount } } }
              }
            }
          }
        }`,
        { ...partsOf(ref.repository), number: ref.number },
      );
      if (!answer.ok) return answer;
      return {
        ok: true,
        value: answer.value.data.repository.pullRequest.commits.nodes.flatMap((node) =>
          node
            ? [
                {
                  subject: node.commit.messageHeadline,
                  authoredAt: utc(node.commit.authoredDate),
                  isMerge: node.commit.parents.totalCount > 1,
                },
              ]
            : [],
        ),
      };
    },

    async readFile(repository, path, commit) {
      const answer = await http.send({
        path: `/repos/${repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}`,
        query: { ref: commit },
        accept: 'application/vnd.github.raw+json',
      });
      return answer.ok ? { ok: true, value: answer.value.text } : answer;
    },

    postReview: (ref, review, posting) => postGithubReview({ http, pauseMs }, ref, review, posting),
    stopReview: (ref, review, progress) => stopGithubReview(http, ref, review, progress),
  };
}

interface Page<Item> {
  items: Item[];
  pageInfo: z.infer<typeof pageInfoSchema>;
}

async function everyPage<Item>(
  readPage: (after: string | null) => Promise<ForgeResult<Page<Item>>>,
): Promise<ForgeResult<Item[]>> {
  const items: Item[] = [];
  let after: string | null = null;
  for (let page = 0; page < mostPages; page += 1) {
    const answer = await readPage(after);
    if (!answer.ok) return answer;
    items.push(...answer.value.items);
    if (!answer.value.pageInfo.hasNextPage) break;
    after = answer.value.pageInfo.endCursor;
  }
  return { ok: true, value: items };
}

function partsOf(repository: string) {
  const [owner = '', name = ''] = repository.split('/');
  return { owner, name };
}

const fileSchema = z.object({
  sha: z.string().nullable(),
  filename: z.string(),
  previous_filename: z.string().optional(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changes: z.number(),
  patch: z.string().optional(),
});

function toForgeFile(file: z.infer<typeof fileSchema>): ForgeFile {
  const known = ['added', 'removed', 'renamed', 'copied'] as const;
  const status = known.find((name) => name === file.status) ?? 'modified';
  const omitted = whyOmitted(file, status);
  return {
    path: file.filename,
    oldPath: file.previous_filename ?? file.filename,
    status,
    additions: file.additions,
    deletions: file.deletions,
    // GitHub does not give file modes here.
    oldMode: null,
    newMode: null,
    generated: false,
    patch: file.patch ?? null,
    omitted,
    ...(omitted && file.sha ? { blob: file.sha } : {}),
  };
}

/** GitHub leaves the patch out without saying why. */
function whyOmitted(
  file: z.infer<typeof fileSchema>,
  status: ForgeFile['status'],
): ForgeFile['omitted'] {
  if (file.patch !== undefined) return null;
  if (file.changes > 0) return 'too_large';
  // `changed` is a new file mode or type, and a file can be renamed without other changes.
  const isUnchanged = status === 'renamed' || status === 'copied' || file.status === 'changed';
  return isUnchanged || file.sha === emptyBlob ? null : 'binary';
}

const commitSchema = z.object({
  commit: z.object({
    messageHeadline: z.string(),
    authoredDate: z.string(),
    parents: z.object({ totalCount: z.number() }),
  }),
});

const commentFields = 'id body createdAt url viewerDidAuthor author { login }';

const commentSchema = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
  viewerDidAuthor: z.boolean(),
  author: z.object({ login: z.string() }).nullable(),
});

const reviewSchema = commentSchema.extend({ state: z.string() });

const threadFields = `reviewThreads id path isOutdated isResolved subjectType diffSide
  line startLine originalLine originalStartLine
  comments(first: 100) { nodes { ${commentFields} state } }`.replaceAll(/\s+/g, ' ');

const threadSchema = z.object({
  id: z.string(),
  path: z.string(),
  isOutdated: z.boolean(),
  isResolved: z.boolean(),
  subjectType: z.string(),
  diffSide: z.string(),
  line: z.number().nullable(),
  startLine: z.number().nullable(),
  originalLine: z.number().nullable(),
  originalStartLine: z.number().nullable(),
  comments: z.object({ nodes: z.array(reviewSchema.nullable()) }),
});

function toThread(thread: z.infer<typeof threadSchema>): ForgeThread[] {
  const comments = thread.comments.nodes
    .filter((comment) => comment !== null)
    // Pending ones are the user's own, written on GitHub and not submitted.
    .filter(({ state }) => state !== 'PENDING')
    .map(toComment);
  if (comments.length === 0) return [];
  const { path } = thread;
  const end = thread.line ?? thread.originalLine;
  const start = (thread.line === null ? thread.originalStartLine : thread.startLine) ?? end;
  const isOnLines = thread.subjectType === 'LINE' && end !== null && start !== null;
  return [
    {
      id: thread.id,
      place: isOnLines
        ? {
            kind: 'lines',
            path,
            side: thread.diffSide === 'LEFT' ? 'old' : 'new',
            // The two can be on different sides, where their order means nothing.
            start: Math.min(start, end),
            end,
          }
        : { kind: 'file', path },
      outdated: thread.isOutdated,
      resolved: thread.isResolved,
      comments,
    },
  ];
}

function toComment(comment: z.infer<typeof commentSchema>) {
  return {
    id: comment.id,
    author: comment.author?.login ?? 'ghost',
    body: comment.body,
    at: utc(comment.createdAt),
    url: comment.url,
    mine: comment.viewerDidAuthor,
  };
}
