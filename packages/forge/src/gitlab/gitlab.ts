import type { ChangeRef, Forge, ForgeChange, ForgeFile, ForgeResult, ForgeThread } from '@eng/core';
import { z } from 'zod';
import { createHttp, failed } from '../http';
import { interrupted, notPosted } from '../posting';
import { askGitlab, changePath, readEveryPage } from './api';
import { changeFields, changeSchema, toForgeChange, utc } from './changes';
import type { Position } from './position';
import { noteSchema, noteUrl, postGitlabReview, stopGitlabReview } from './post-review';

const pageSize = 50;
const mostPages = 20;
/** GitLab gives the newest first. */
const newestCommits = 100;

interface Options {
  token: string;
  /** Null for gitlab.com. */
  address: string | null;
  settleMs?: number;
}

const pageSchema = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(changeSchema.nullable()),
});

export function createGitlab({ token, address, settleMs = 1_500 }: Options): Forge {
  const http = createHttp({
    baseUrl: address ?? 'https://gitlab.com',
    service: 'GitLab',
    headers: { Authorization: `Bearer ${token}` },
  });
  let me: string | undefined;

  async function whoAmI(): Promise<ForgeResult<string>> {
    if (me) return { ok: true, value: me };
    const answer = await http.read(z.object({ username: z.string() }), { path: '/api/v4/user' });
    if (!answer.ok) return answer;
    me = answer.value.value.username;
    return { ok: true, value: me };
  }

  /** `list` is a field of the user or, with a repository, of that project. */
  async function readList(list: string, repository?: string): Promise<ForgeResult<ForgeChange[]>> {
    const login = await whoAmI();
    if (!login.ok) return login;
    const parent = repository === undefined ? 'currentUser' : 'project(fullPath: $path)';
    const changes: ForgeChange[] = [];
    let after: string | null = null;
    for (let page = 0; page < mostPages; page += 1) {
      const answer: ForgeResult<{ parent: { list: z.infer<typeof pageSchema> | null } | null }> =
        await askGitlab(
          http,
          z.object({ parent: z.object({ list: pageSchema.nullable() }).nullable() }),
          `query($after: String${repository === undefined ? '' : ', $path: ID!'}) {
            parent: ${parent} {
              list: ${list}(state: opened, first: ${pageSize}, after: $after) {
                pageInfo { hasNextPage endCursor }
                nodes { ...ChangeFields }
              }
            }
          }
          ${changeFields}`,
          { after, ...(repository === undefined ? {} : { path: repository }) },
        );
      if (!answer.ok) return answer;
      const found: z.infer<typeof pageSchema> | null | undefined = answer.value.parent?.list;
      if (!found) return mayNotSee();
      changes.push(
        ...found.nodes.flatMap((change) => (change ? [toForgeChange(change, login.value)] : [])),
      );
      if (!found.pageInfo.hasNextPage) break;
      after = found.pageInfo.endCursor;
    }
    return { ok: true, value: changes };
  }

  /** When the user was last asked for each review, by the address of the change. */
  async function readRequestTimes(): Promise<ForgeResult<Map<string, string>>> {
    const schema = z.object({
      currentUser: z
        .object({
          todos: z
            .object({
              nodes: z.array(z.object({ createdAt: z.string(), targetUrl: z.string().nullable() })),
            })
            .nullable(),
        })
        .nullable(),
    });
    const answer = await askGitlab(
      http,
      schema,
      `{ currentUser { todos(
        action: [review_requested], type: [MERGEREQUEST], state: [pending, done],
        sort: CREATED_DESC, first: 100
      ) { nodes { createdAt targetUrl } } } }`,
      {},
    );
    if (!answer.ok) return answer;
    const times = new Map<string, string>();
    // From old to new, so the last request stays.
    for (const { createdAt, targetUrl } of (
      answer.value.currentUser?.todos?.nodes ?? []
    ).toReversed()) {
      if (targetUrl) times.set(targetUrl, utc(createdAt));
    }
    return { ok: true, value: times };
  }

  /** Empty when GitLab refuses, as it does above 20 MiB. It only tells whether a file changed. */
  async function readBlobs(repository: string, commit: string, files: ForgeFile[]) {
    if (files.length === 0) return new Map<string, string>();
    const blob = z.object({ path: z.string(), oid: z.string() });
    const answer = await askGitlab(
      http,
      z.object({
        project: z.object({
          repository: z.object({ blobs: z.object({ nodes: z.array(blob) }) }),
        }),
      }),
      `query($path: ID!, $commit: String!, $files: [String!]!) {
        project(fullPath: $path) {
          repository { blobs(ref: $commit, paths: $files, first: ${pageSize}) { nodes { path oid } } }
        }
      }`,
      { path: repository, commit, files: files.slice(0, pageSize).map(({ path }) => path) },
    );
    return new Map(
      answer.ok
        ? answer.value.project.repository.blobs.nodes.map(({ path, oid }) => [path, oid])
        : [],
    );
  }

  /**
   * Which open changes wait for an approval that the user can give as a member of a group. GitLab
   * has such rules only on paid plans. Without them it has none to show, or refuses the question.
   */
  async function readApprovalGroups(repository: string, login: string) {
    const schema = z.object({
      project: z.object({
        mergeRequests: z.object({
          nodes: z.array(
            z.object({
              iid: z.string(),
              approvalState: z.object({ rules: z.array(ruleSchema).nullable() }).nullable(),
            }),
          ),
        }),
      }),
    });
    const answer = await askGitlab(
      http,
      schema,
      `query($path: ID!) {
        project(fullPath: $path) {
          mergeRequests(state: opened, first: ${pageSize}) {
            nodes {
              iid
              approvalState { rules {
                approved
                eligibleApprovers { username }
                groups { nodes { fullPath } }
              } }
            }
          }
        }
      }`,
      { path: repository },
    );
    if (!answer.ok) return answer.problem.kind === 'refused' ? done(new Map()) : answer;
    return done(
      new Map(
        answer.value.project.mergeRequests.nodes.map(({ iid, approvalState }) => [
          Number(iid),
          (approvalState?.rules ?? []).flatMap((rule) => groupsWaitingFor(login, rule)),
        ]),
      ),
    );

    function done(value: Map<number, string[]>): ForgeResult<Map<number, string[]>> {
      return { ok: true, value };
    }
  }

  function mayNotSee() {
    return failed('not_found', 'GitLab found nothing here, or the token may not see it.');
  }

  async function contextFor(ref: ChangeRef) {
    const login = await whoAmI();
    if (!login.ok) return login;
    const context = { http, ref, url: changePath(ref), me: login.value, settleMs };
    return { ok: true, value: context } as const;
  }

  async function readChange(ref: ChangeRef): ReturnType<Forge['readChange']> {
    const login = await whoAmI();
    if (!login.ok) return login;
    const schema = z.object({
      project: z
        .object({
          mergeRequest: changeSchema
            .extend({
              description: z.string().nullable(),
              state: z.string(),
              diffRefs: z
                .object({
                  baseSha: z.string().nullable(),
                  headSha: z.string(),
                  startSha: z.string(),
                })
                .nullable(),
            })
            .nullable(),
        })
        .nullable(),
    });
    const answer = await askGitlab(
      http,
      schema,
      `query($path: ID!, $iid: String!) {
        project(fullPath: $path) {
          mergeRequest(iid: $iid) {
            ...ChangeFields description state diffRefs { baseSha headSha startSha }
          }
        }
      }
      ${changeFields}`,
      { path: ref.repository, iid: String(ref.number) },
    );
    if (!answer.ok) return answer;
    const change = answer.value.project?.mergeRequest;
    if (!change) return mayNotSee();
    const { diffRefs } = change;
    if (!diffRefs) {
      return failed('unreachable', 'GitLab is still preparing this change. Try again soon.');
    }
    return {
      ok: true,
      value: {
        ...toForgeChange(change, login.value),
        headCommit: diffRefs.headSha,
        description: change.description ?? '',
        open: change.state === 'opened',
        baseCommit: diffRefs.baseSha ?? diffRefs.startSha,
        startCommit: diffRefs.startSha,
      },
    };
  }

  return {
    name: 'gitlab',
    whoAmI,
    readChange,

    async listRepositories(owner) {
      const schema = z.object({ path_with_namespace: z.string() });
      const projects = await readEveryPage(http, schema, '/api/v4/projects', {
        membership: 'true',
        archived: 'false',
        simple: 'true',
        order_by: 'last_activity_at',
      });
      if (!projects.ok) return projects;
      const names = projects.value.map((project) => project.path_with_namespace);
      return { ok: true, value: names.filter((name) => !owner || name.startsWith(`${owner}/`)) };
    },

    async findRepository(repository) {
      const schema = z.object({
        path_with_namespace: z.string(),
        web_url: z.string(),
        default_branch: z.string().nullish(),
      });
      const answer = await http.read(schema, {
        path: `/api/v4/projects/${encodeURIComponent(repository)}`,
      });
      if (!answer.ok) return answer;
      const project = answer.value.value;
      return {
        ok: true,
        value: {
          repository: project.path_with_namespace,
          url: project.web_url,
          defaultBranch: project.default_branch ?? 'main',
        },
      };
    },

    async listToReview() {
      const changes = await readList('reviewRequestedMergeRequests');
      if (!changes.ok) return changes;
      const times = await readRequestTimes();
      if (!times.ok) return times;
      return {
        ok: true,
        value: changes.value.map((change) => ({
          ...change,
          request: change.request && {
            ...change.request,
            at: times.value.get(change.url) ?? change.request.at,
          },
        })),
      };
    },

    listMine: () => readList('authoredMergeRequests'),

    async listOpen(repository) {
      const login = await whoAmI();
      if (!login.ok) return login;
      const changes = await readList('mergeRequests', repository);
      if (!changes.ok) return changes;
      const groups = await readApprovalGroups(repository, login.value);
      if (!groups.ok) return groups;
      return {
        ok: true,
        value: changes.value.map((change) => {
          const waiting = groups.value.get(change.number) ?? [];
          if (waiting.length === 0 || change.mine) return change;
          const at = change.request?.at ?? change.createdAt;
          return { ...change, request: { at, groups: [...new Set(waiting)] } };
        }),
      };
    },

    async readDiff(ref) {
      const versions = await http.read(
        z.array(z.object({ state: z.string(), head_commit_sha: z.string() })),
        { path: `${changePath(ref)}/versions` },
      );
      if (!versions.ok) return versions;
      const read = await readEveryPage(http, fileSchema, `${changePath(ref)}/diffs`);
      if (!read.ok) return read;
      const [version] = versions.value.value;
      const files = read.value.map(toForgeFile);
      const omitted = files.filter((file) => file.omitted && file.status !== 'removed');
      const blobs = version && (await readBlobs(ref.repository, version.head_commit_sha, omitted));
      return {
        ok: true,
        value: {
          files: files.map((file) => {
            const blob = blobs?.get(file.path);
            return blob ? { ...file, blob } : file;
          }),
          complete: version?.state !== 'overflow',
        },
      };
    },

    async readThreads(ref) {
      const login = await whoAmI();
      if (!login.ok) return login;
      const change = await readChange(ref);
      if (!change.ok) return change;
      const discussions = await readEveryPage(
        http,
        z.object({ id: z.string(), notes: z.array(noteSchema) }),
        `${changePath(ref)}/discussions`,
      );
      if (!discussions.ok) return discussions;
      return {
        ok: true,
        value: discussions.value.flatMap(({ id, notes }): ForgeThread[] => {
          const written = notes.filter(({ system }) => !system);
          const [first] = written;
          if (!first) return [];
          return [
            {
              id,
              place: toPlace(first.position),
              // GitLab moves a comment along with its lines for as long as they are in the diff.
              outdated: Boolean(
                first.position?.head_sha && first.position.head_sha !== change.value.headCommit,
              ),
              resolved: written.some(({ resolvable }) => resolvable)
                ? written.every(({ resolvable, resolved }) => !resolvable || resolved)
                : false,
              comments: written.map((note) => ({
                id: String(note.id),
                author: note.author.username,
                body: note.body,
                at: utc(note.created_at),
                url: noteUrl(http, ref, note.id),
                mine: note.author.username === login.value,
              })),
            },
          ];
        }),
      };
    },

    async readCommits(ref) {
      const answer = await http.read(z.array(commitSchema), {
        path: `${changePath(ref)}/commits`,
        query: { per_page: String(newestCommits) },
      });
      if (!answer.ok) return answer;
      return {
        ok: true,
        value: answer.value.value.map(({ title, authored_date, parent_ids }) => ({
          subject: title,
          authoredAt: utc(authored_date),
          isMerge: (parent_ids?.length ?? 0) > 1,
        })),
      };
    },

    async readFile(repository, path, commit) {
      const project = encodeURIComponent(repository);
      const answer = await http.send({
        path: `/api/v4/projects/${project}/repository/files/${encodeURIComponent(path)}/raw`,
        query: { ref: commit },
        accept: '*/*',
      });
      return answer.ok ? { ok: true, value: answer.value.text } : answer;
    },

    async postReview(ref, review, posting) {
      const context = await contextFor(ref);
      if (context.ok) return postGitlabReview(context.value, review, posting);
      return posting.progress
        ? interrupted(review, context.problem)
        : notPosted(review, context.problem);
    },

    async stopReview(ref, review, progress) {
      const context = await contextFor(ref);
      if (!context.ok) return interrupted(review, context.problem);
      return stopGitlabReview(context.value, review, progress);
    },
  };
}

const ruleSchema = z.object({
  approved: z.boolean().nullable(),
  eligibleApprovers: z.array(z.object({ username: z.string() })).nullable(),
  groups: z.object({ nodes: z.array(z.object({ fullPath: z.string() })) }).nullable(),
});

function groupsWaitingFor(login: string, rule: z.infer<typeof ruleSchema>): string[] {
  const mayApprove = rule.eligibleApprovers?.some(({ username }) => username === login);
  if (rule.approved || !mayApprove) return [];
  return (rule.groups?.nodes ?? []).map(({ fullPath }) => fullPath);
}

const commitSchema = z.object({
  title: z.string(),
  authored_date: z.string(),
  // In the documentation's list of fields, and not in its example.
  parent_ids: z.array(z.string()).nullish(),
});

const fileSchema = z.object({
  old_path: z.string(),
  new_path: z.string(),
  a_mode: z.string().nullish(),
  b_mode: z.string().nullish(),
  diff: z.string(),
  new_file: z.boolean(),
  renamed_file: z.boolean(),
  deleted_file: z.boolean(),
  generated_file: z.boolean().nullish(),
  // GitLab before 18.4 does not send these.
  collapsed: z.boolean().nullish(),
  too_large: z.boolean().nullish(),
});

function toForgeFile(file: z.infer<typeof fileSchema>): ForgeFile {
  const isBinary = /^Binary files .* differ$/m.test(file.diff) && !file.diff.includes('@@ ');
  const isTooLarge = file.collapsed || file.too_large;
  const patch = file.diff === '' || isBinary || isTooLarge ? null : file.diff;
  const { additions, deletions } = countLines(patch ?? '');
  const hasNewMode = file.a_mode !== file.b_mode && !file.new_file && !file.deleted_file;
  return {
    path: file.new_path,
    oldPath: file.old_path,
    status: statusOf(file),
    additions,
    deletions,
    oldMode: hasNewMode ? (file.a_mode ?? null) : null,
    newMode: hasNewMode ? (file.b_mode ?? null) : null,
    generated: file.generated_file ?? false,
    patch,
    omitted: isTooLarge ? 'too_large' : isBinary ? 'binary' : null,
  };
}

function statusOf(file: z.infer<typeof fileSchema>): ForgeFile['status'] {
  if (file.new_file) return 'added';
  if (file.deleted_file) return 'removed';
  return file.renamed_file ? 'renamed' : 'modified';
}

/** GitLab gives no counts per file. The first line of a patch from GitLab is a hunk header. */
function countLines(patch: string) {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+')) additions += 1;
    else if (line.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

function toPlace(position: Position | null | undefined): ForgeThread['place'] {
  const path = position?.new_path ?? position?.old_path;
  if (!position || !path) return { kind: 'change' };
  // An unchanged line has both numbers, and is shown on the new side.
  const side = position.new_line ? 'new' : 'old';
  const end = position.new_line ?? position.old_line;
  if (!end) return { kind: 'file', path };
  const first = position.line_range?.start;
  const start = (side === 'new' ? first?.new_line : first?.old_line) ?? end;
  return { kind: 'lines', path, side, start: Math.min(start, end), end };
}
