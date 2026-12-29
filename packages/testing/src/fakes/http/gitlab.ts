import type { Place } from '@eng/contracts';
import { buildSchema, graphql } from 'graphql';
import {
  addNote,
  approvalsOf,
  type ForgeWorld,
  findWorldChange,
  isInDiff,
  nextWorldId,
  publishReview,
  type WorldChange,
  type WorldNote,
} from '../forge-world';
import { pageOf, serveWorld } from './serve-world';

const schema = buildSchema(
  await Bun.file(new URL('../../fixtures/gitlab.graphql', import.meta.url)).text(),
);

/** The parts of a position that the fake looks at. */
interface Position {
  head_sha: string;
  position_type: string;
  new_path?: string;
  old_line?: number;
  new_line?: number;
  line_range?: { start: { old_line?: number; new_line?: number } };
}

interface Paging {
  first: number;
  after?: string;
}

const pipelineStates = { passed: 'SUCCESS', failed: 'FAILED', running: 'RUNNING', none: null };
const reviewStates = {
  comment: 'REVIEWED',
  approve: 'APPROVED',
  request_changes: 'REQUESTED_CHANGES',
};

/** Answers as GitLab's documentation describes, checking each query against its schema. */
export function serveGitlab(world: ForgeWorld, token: string, { isPaid = true } = {}) {
  let origin = '';
  const sentPositions = new Map<number, Position | undefined>();

  const listOf = (isWanted: (change: WorldChange) => boolean, { first, after }: Paging) =>
    pageOf(
      world.changes.filter((change) => change.open && isWanted(change)).map(changeNode),
      first,
      after,
    );
  const root = {
    currentUser: () => ({
      authoredMergeRequests: (paging: Paging) =>
        listOf(({ author }) => author === world.me, paging),
      reviewRequestedMergeRequests: (paging: Paging) =>
        listOf((change) => reviewersOf(change).includes(world.me), paging),
      todos: () => ({
        nodes: world.changes
          .flatMap((change) =>
            change.requests
              .filter(({ reviewer }) => reviewer === world.me)
              .map(({ at }) => ({ createdAt: at, targetUrl: urlOf(change) })),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      }),
    }),
    project({ fullPath }: { fullPath: string }) {
      if (!world.repositories.has(fullPath)) return null;
      return {
        fullPath,
        repository: {
          blobs({ paths, ref }: { paths: string[]; ref: string }) {
            const change = world.changes.find(({ headCommit }) => headCommit === ref);
            const files = change?.files.filter(({ path }) => paths.includes(path)) ?? [];
            return {
              nodes: files.flatMap(({ path, blob }) => (blob ? [{ path, oid: blob }] : [])),
            };
          },
        },
        mergeRequests: (paging: Paging) =>
          listOf(({ repository }) => repository === fullPath, paging),
        mergeRequest({ iid }: { iid: string }) {
          const change = findWorldChange(world, { repository: fullPath, number: Number(iid) });
          return change ? changeNode(change) : null;
        },
      };
    },
  };

  function urlOf({ repository, number }: WorldChange): string {
    return `${origin}/${repository}/-/merge_requests/${number}`;
  }

  function reviewersOf({ requests }: WorldChange): string[] {
    const people = requests.map(({ reviewer }) => reviewer).filter((name) => !world.teams[name]);
    return [...new Set(people)];
  }

  function reviewStateOf(change: WorldChange, reviewer: string): string {
    const isAsked = change.requests.some(
      (request) => request.open && request.reviewer === reviewer,
    );
    const review = change.reviews.findLast(({ author }) => author === reviewer);
    return review && !isAsked ? reviewStates[review.verdict] : 'UNREVIEWED';
  }

  function changeNode(change: WorldChange) {
    const status = pipelineStates[change.checks];
    const additions = change.files.reduce((sum, file) => sum + file.additions, 0);
    const deletions = change.files.reduce((sum, file) => sum + file.deletions, 0);
    return {
      iid: String(change.number),
      title: change.title,
      description: change.description,
      webUrl: urlOf(change),
      createdAt: change.createdAt.replace('.000Z', 'Z'),
      updatedAt: change.updatedAt.replace('.000Z', 'Z'),
      draft: change.draft,
      state: change.open ? 'opened' : 'merged',
      sourceBranch: change.sourceBranch,
      targetBranch: change.targetBranch,
      diffHeadSha: change.headCommit,
      sourceProjectId: change.fromFork ? 2 : 1,
      targetProjectId: 1,
      diffRefs: {
        baseSha: change.baseCommit,
        startSha: change.baseCommit,
        headSha: change.headCommit,
      },
      diffStatsSummary: {
        additions,
        deletions,
        changes: additions + deletions,
        fileCount: change.files.length,
      },
      author: { username: change.author },
      project: { fullPath: change.repository },
      conflicts: change.conflicts ?? false,
      headPipeline: status && { status },
      approved: approvalsOf(change).enough,
      approvedBy: { nodes: approvalsOf(change).by.map((username) => ({ username })) },
      reviewers: {
        nodes: reviewersOf(change).map((username) => ({
          username,
          mergeRequestInteraction: { reviewState: reviewStateOf(change, username) },
        })),
      },
      approvalState: { rules: isPaid ? approvalRules(change) : null },
    };
  }

  function approvalRules(change: WorldChange) {
    return change.requests
      .filter(({ reviewer }) => world.teams[reviewer])
      .map(({ reviewer, open }) => ({
        name: `Approval by ${reviewer}`,
        approved: !open,
        eligibleApprovers: world.teams[reviewer]?.map((username) => ({ username })),
        groups: { nodes: [{ fullPath: reviewer }] },
      }));
  }

  async function answerQuery(request: Request): Promise<Response> {
    const { query, variables } = (await request.json()) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const result = await graphql({
      schema,
      source: query,
      rootValue: root,
      variableValues: variables,
    });
    if (result.errors) throw result.errors[0];
    return Response.json({ data: result.data });
  }

  function positionOf(place: Place, note: { id: number; headCommit: string }): unknown {
    if (place.kind === 'change') return null;
    const shas = { base_sha: 'b', start_sha: 'b', head_sha: note.headCommit };
    const paths = { old_path: place.path, new_path: place.path };
    if (place.kind === 'file') return { ...shas, ...paths, position_type: 'file' };
    const sent = sentPositions.get(note.id);
    if (sent) return { ...sent, line_range: sent.line_range ?? null };
    const number = (line: number) =>
      place.side === 'new'
        ? { old_line: null, new_line: line }
        : { old_line: line, new_line: null };
    return {
      ...shas,
      ...paths,
      position_type: 'text',
      ...number(place.end),
      line_range: { start: number(place.start), end: number(place.end) },
    };
  }

  function noteJson(note: WorldNote) {
    return {
      id: note.id,
      type: note.place.kind === 'change' ? null : 'DiffNote',
      body: note.body,
      created_at: note.at,
      system: false,
      resolvable: note.place.kind !== 'change',
      resolved: note.resolved,
      author: { id: 1, username: note.author },
      ...(note.place.kind === 'change' ? {} : { position: positionOf(note.place, note) }),
    };
  }

  function publishDrafts(change: WorldChange, body: { reviewer_state?: string; ids?: number[] }) {
    const isChosen = ({ id }: { id: number }) => body.ids?.includes(id) ?? true;
    for (const { id, body: text, place } of change.drafts.filter(isChosen)) {
      if (/^\/\w+$/m.test(text)) throw new Error('This would have run a command');
      const note = addNote(change, {
        author: world.me,
        body: text.replaceAll('\r', '').trimEnd(),
        place,
      });
      sentPositions.set(note.id, sentPositions.get(id));
    }
    change.drafts = change.drafts.filter((draft) => !isChosen(draft));
    if (!body.reviewer_state) return;
    const mayBlock = isPaid && reviewersOf(change).includes(world.me);
    const isBlocking = body.reviewer_state === 'requested_changes' && mayBlock;
    publishReview(world, change, isBlocking ? 'request_changes' : 'comment');
  }

  async function answerDrafts(
    request: Request,
    change: WorldChange,
    rest: string,
    url: URL,
  ): Promise<Response> {
    if (rest === '/bulk_publish') {
      publishDrafts(change, (await request.json()) as { reviewer_state?: string; ids?: number[] });
      return new Response(null, { status: 204 });
    }
    if (request.method === 'DELETE') {
      const id = Number(rest.slice(1));
      if (!change.drafts.some((draft) => draft.id === id)) return notFound();
      change.drafts = change.drafts.filter((draft) => draft.id !== id);
      return new Response(null, { status: 204 });
    }
    if (request.method === 'GET') {
      const drafts = change.drafts.map(({ id, body, place }) => ({
        id,
        note: body,
        position: positionOf(place, { id, headCommit: change.headCommit }) ?? {
          position_type: 'text',
          old_path: null,
          new_path: null,
        },
      }));
      return pageJson(drafts, url);
    }
    const { note, position } = (await request.json()) as { note: string; position?: Position };
    const place = placeOf(position);
    if (!isInDiff(change, place) || (position && position.head_sha !== change.headCommit)) {
      const message = '400 Bad request - Note {:line_code=>["can\'t be blank"]}';
      return Response.json({ message }, { status: 400 });
    }
    const id = nextWorldId();
    change.drafts.push({ id, body: note, place });
    sentPositions.set(id, position);
    return Response.json({ id, note }, { status: 201 });
  }

  async function answerChange(
    request: Request,
    change: WorldChange,
    rest: string,
    url: URL,
  ): Promise<Response> {
    if (rest.startsWith('/draft_notes')) {
      return answerDrafts(request, change, rest.slice('/draft_notes'.length), url);
    }
    if (rest === '/versions') {
      return Response.json([{ id: 1, state: 'collected', head_commit_sha: change.headCommit }]);
    }
    if (rest === '/diffs') return pageJson(change.files.map(diffJson), url);
    if (rest === '/commits') {
      const commits = change.commits.map(({ subject, authoredAt, isMerge }) => ({
        title: subject,
        authored_date: authoredAt.replace('Z', '+00:00'),
        parent_ids: isMerge ? ['a', 'b'] : ['a'],
      }));
      return pageJson(commits.reverse(), url);
    }
    if (rest === '/notes') {
      return Response.json(change.notes.map(({ id }) => ({ id })).reverse());
    }
    if (rest === '/discussions') {
      const first = change.notes.filter(({ answers }) => answers === null);
      const discussions = first.map((note) => ({
        id: `d${note.id}`,
        individual_note: false,
        notes: [note, ...change.notes.filter(({ answers }) => answers === note.id)].map(noteJson),
      }));
      const system = { ...addSystemNote(), id: 'system' };
      return pageJson([system, ...discussions], url);
    }
    if (rest === '/reviewers') {
      return Response.json(
        reviewersOf(change).map((username) => ({
          user: { username },
          state: reviewStateOf(change, username).toLowerCase(),
        })),
      );
    }
    if (rest === '/approvals') {
      const approvers = change.reviews.filter(({ verdict }) => verdict === 'approve');
      return Response.json({
        approved_by: approvers.map(({ author }) => ({ user: { username: author } })),
      });
    }
    if (rest === '/approve') {
      const { sha } = (await request.json()) as { sha: string };
      if (sha !== change.headCommit) {
        return Response.json({ message: 'SHA does not match HEAD' }, { status: 409 });
      }
      publishReview(world, change, 'approve');
      return Response.json({}, { status: 201 });
    }
    return notFound();
  }

  const server = serveWorld(world, token, (request, url) => {
    if (url.pathname === '/api/graphql') return answerQuery(request);
    if (url.pathname === '/api/v4/user') return Response.json({ id: 1, username: world.me });
    if (url.pathname === '/api/v4/projects') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const perPage = Number(url.searchParams.get('per_page') ?? 20);
      const names = [...world.repositories.keys()].slice((page - 1) * perPage, page * perPage);
      return Response.json(names.map((name) => ({ id: 1, path_with_namespace: name })));
    }
    const [, project = '', rest = ''] =
      /^\/api\/v4\/projects\/([^/]+)(\/.*)?$/.exec(url.pathname) ?? [];
    const repository = decodeURIComponent(project);
    const known = world.repositories.get(repository);
    if (!known) return notFound();
    if (rest === '') {
      return Response.json({
        id: 1,
        path_with_namespace: repository,
        web_url: `${origin}/${repository}`,
        default_branch: known.defaultBranch,
      });
    }
    const file = /^\/repository\/files\/([^/]+)\/raw$/.exec(rest);
    if (file) {
      const path = decodeURIComponent(file[1] ?? '');
      const text = known.files.get(`${url.searchParams.get('ref')}:${path}`);
      return text === undefined ? notFound() : new Response(text);
    }
    const [, number, part = ''] = /^\/merge_requests\/(\d+)(\/.*)?$/.exec(rest) ?? [];
    const change = findWorldChange(world, { repository, number: Number(number) });
    return change ? answerChange(request, change, part, url) : notFound();
  });
  origin = server.url.origin;
  return server;
}

function addSystemNote() {
  const note = {
    id: 1,
    body: 'requested review from @sam',
    created_at: '2026-01-01T09:00:00.000Z',
    system: true,
    author: { username: 'ana' },
  };
  return { individual_note: true, notes: [note] };
}

function diffJson(file: WorldChange['files'][number]) {
  const isBinary = file.omitted === 'binary';
  return {
    old_path: file.oldPath,
    new_path: file.path,
    a_mode: file.oldMode ?? '100644',
    b_mode: file.newMode ?? '100644',
    diff: isBinary
      ? `Binary files a/${file.oldPath} and b/${file.path} differ\n`
      : (file.patch ?? ''),
    new_file: file.status === 'added',
    renamed_file: file.status === 'renamed',
    deleted_file: file.status === 'removed',
    generated_file: file.generated,
    collapsed: false,
    too_large: file.omitted === 'too_large',
  };
}

function placeOf(position: Position | undefined): Place {
  if (!position) return { kind: 'change' };
  const path = position.new_path ?? '';
  if (position.position_type === 'file') return { kind: 'file', path };
  const side = position.new_line ? 'new' : 'old';
  const end = position.new_line ?? position.old_line ?? 0;
  const first = position.line_range?.start;
  const start = (side === 'new' ? first?.new_line : first?.old_line) ?? end;
  return { kind: 'lines', path, side, start, end };
}

function pageJson(items: unknown[], url: URL): Response {
  const perPage = Number(url.searchParams.get('per_page') ?? 20);
  const page = Number(url.searchParams.get('page') ?? 1);
  const hasMore = page * perPage < items.length;
  return Response.json(items.slice((page - 1) * perPage, page * perPage), {
    headers: { 'x-next-page': hasMore ? String(page + 1) : '' },
  });
}

function notFound(): Response {
  return Response.json({ message: '404 Not found' }, { status: 404 });
}
