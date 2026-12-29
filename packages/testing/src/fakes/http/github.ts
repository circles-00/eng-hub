import type { Place, Verdict } from '@eng/contracts';
import {
  buildSchema,
  type DocumentNode,
  graphql,
  Kind,
  parse,
  type SelectionSetNode,
} from 'graphql';
import {
  addNote,
  approvalsOf,
  changesRequestedIn,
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
  await Bun.file(new URL('../../fixtures/github.graphql', import.meta.url)).text(),
);

interface Paging {
  first: number;
  after?: string;
}

interface ThreadInput {
  pullRequestReviewId: string;
  path: string;
  body: string;
  subjectType: 'LINE' | 'FILE';
  side: 'LEFT' | 'RIGHT';
  line?: number;
  startLine?: number;
}

const checkStates = { passed: 'SUCCESS', failed: 'FAILURE', running: 'PENDING', none: null };
const reviewStates = {
  comment: 'COMMENTED',
  approve: 'APPROVED',
  request_changes: 'CHANGES_REQUESTED',
};
const verdicts: Record<string, Verdict> = {
  COMMENT: 'comment',
  APPROVE: 'approve',
  REQUEST_CHANGES: 'request_changes',
};

const mostNodes = 500_000;

/** As GitHub does before it runs a query: every list counts in full, once for each item around it. */
function countNodes({ definitions }: DocumentNode): number {
  const fragments = new Map(
    definitions.flatMap((each) =>
      each.kind === Kind.FRAGMENT_DEFINITION ? [[each.name.value, each.selectionSet]] : [],
    ),
  );
  const countIn = (set: SelectionSetNode | undefined, around: number): number =>
    (set?.selections ?? []).reduce((sum, each) => {
      if (each.kind === Kind.FRAGMENT_SPREAD) {
        return sum + countIn(fragments.get(each.name.value), around);
      }
      if (each.kind === Kind.INLINE_FRAGMENT) return sum + countIn(each.selectionSet, around);
      const size = each.arguments?.find(({ name }) =>
        ['first', 'last'].includes(name.value),
      )?.value;
      if (size?.kind !== Kind.INT) return sum + countIn(each.selectionSet, around);
      const count = around * Number(size.value);
      return sum + count + countIn(each.selectionSet, count);
    }, 0);
  return definitions.reduce(
    (sum, each) =>
      sum + (each.kind === Kind.OPERATION_DEFINITION ? countIn(each.selectionSet, 1) : 0),
    0,
  );
}

/** Answers as GitHub's documentation describes, checking each query against its schema. */
export function serveGithub(world: ForgeWorld, token: string) {
  const root = {
    viewer: () => ({ id: 'U_me', login: world.me }),
    node: ({ id }: { id: string }) => findReview(id) ?? fail('NOT_FOUND', 'Could not resolve.'),
    repository: ({ owner, name }: { owner: string; name: string }) =>
      repositoryNode(`${owner}/${name}`),
    search({ query, first, after }: Paging & { query: string }) {
      const isWanted = searches[query];
      if (!isWanted) throw new Error(`The fake doesn't know this search: ${query}`);
      const found = world.changes.filter((change) => change.open && isWanted(change));
      return pageOf(found.map(changeNode), first, after);
    },

    addPullRequestReview({
      input,
    }: {
      input: { pullRequestId: string; commitOID: string; event?: string };
    }) {
      const change = world.changes.find((candidate) => idOf(candidate) === input.pullRequestId);
      if (!change) return fail('NOT_FOUND', 'Could not resolve to a node.');
      if (change.pendingReview) {
        return fail('UNPROCESSABLE', 'User can only have one pending review per pull request');
      }
      change.pendingReview = { id: `PRR_${nextWorldId()}`, commit: input.commitOID };
      return { pullRequestReview: pendingNode(change) };
    },
    addPullRequestReviewThread({ input }: { input: ThreadInput }) {
      const change = changeOfPending(input.pullRequestReviewId);
      const place = placeOf(input);
      if (!isInDiff(change, place)) return { thread: null };
      const draft = { id: nextWorldId(), body: input.body, place };
      change.drafts.push(draft);
      const note = { ...draft, author: world.me, at: change.updatedAt, resolved: false };
      return { thread: threadNode(change, [{ ...note, outdated: false }], 'PENDING') };
    },
    submitPullRequestReview({
      input,
    }: {
      input: { pullRequestReviewId: string; event: string; body?: string };
    }) {
      const change = changeOfPending(input.pullRequestReviewId);
      const verdict = verdicts[input.event] ?? 'comment';
      if (verdict !== 'comment' && change.author === world.me) {
        return fail('UNPROCESSABLE', 'Can not approve your own pull request');
      }
      const notes = [...change.drafts];
      if (input.body) notes.push({ id: 0, body: input.body, place: { kind: 'change' } });
      for (const { body, place } of notes) addNote(change, { author: world.me, body, place });
      submitted.add(input.pullRequestReviewId);
      change.drafts = [];
      change.pendingReview = null;
      publishReview(world, change, verdict);
      return { pullRequestReview: { id: input.pullRequestReviewId } };
    },
    deletePullRequestReview({ input }: { input: { pullRequestReviewId: string } }) {
      const change = changeOfPending(input.pullRequestReviewId);
      change.drafts = [];
      change.pendingReview = null;
      return { clientMutationId: null };
    },
  };

  const submitted = new Set<string>();

  const isAsked = (change: WorldChange) =>
    change.requests.some(
      ({ open, reviewer }) =>
        open && (reviewer === world.me || world.teams[reviewer]?.includes(world.me)),
    );
  const isMine = ({ author }: WorldChange) => author === world.me;
  const open = 'is:pr is:open archived:false';
  const searches: Record<string, (change: WorldChange) => boolean> = {
    [`${open} review-requested:@me`]: isAsked,
    [`${open} reviewed-by:@me -author:@me`]: (change) =>
      !isMine(change) && change.reviews.some(({ author }) => author === world.me),
    [`${open} author:@me`]: isMine,
  };

  function findReview(id: string) {
    if (submitted.has(id)) return { __typename: 'PullRequestReview', id, state: 'COMMENTED' };
    const change = world.changes.find(({ pendingReview }) => pendingReview?.id === id);
    return change && pendingNode(change);
  }

  function pendingNode({ pendingReview, drafts }: WorldChange) {
    return {
      __typename: 'PullRequestReview',
      id: pendingReview?.id,
      body: '',
      state: 'PENDING',
      comments: () => ({ totalCount: drafts.length }),
    };
  }

  function changeOfPending(id: string): WorldChange {
    const change = world.changes.find(({ pendingReview }) => pendingReview?.id === id);
    return change ?? fail('NOT_FOUND', 'Could not resolve to a pending review.');
  }

  function repositoryNode(name: string) {
    const repository = world.repositories.get(name);
    if (!repository) return fail('NOT_FOUND', `Could not resolve to a Repository '${name}'.`);
    return {
      nameWithOwner: name,
      url: `https://github.com/${name}`,
      defaultBranchRef: { name: repository.defaultBranch },
      pullRequest: ({ number }: { number: number }) => {
        const change = findWorldChange(world, { repository: name, number });
        return change ? changeNode(change) : fail('NOT_FOUND', 'Could not resolve.');
      },
      pullRequests: ({ first, after }: Paging) =>
        pageOf(
          world.changes
            .filter((change) => change.open && change.repository === name)
            .map(changeNode),
          first,
          after,
        ),
    };
  }

  function reviewerNode(reviewer: string) {
    const members = world.teams[reviewer];
    if (!members) return { __typename: 'User', id: reviewer, login: reviewer };
    if (!world.mayReadDetails) return fail('FORBIDDEN', 'Your token has not been granted read:org');
    return {
      __typename: 'Team',
      id: reviewer,
      combinedSlug: reviewer,
      members: ({ query = '' }: { query?: string }) => ({
        nodes: members
          .filter((login) => login.includes(query))
          .map((login) => ({ id: login, login })),
      }),
    };
  }

  function changeNode(change: WorldChange) {
    const state = checkStates[change.checks];
    return {
      __typename: 'PullRequest',
      id: idOf(change),
      number: change.number,
      title: change.title,
      body: change.description,
      url: `https://github.com/${change.repository}/pull/${change.number}`,
      createdAt: change.createdAt.replace('.000Z', 'Z'),
      updatedAt: change.updatedAt.replace('.000Z', 'Z'),
      isDraft: change.draft,
      state: change.open ? 'OPEN' : 'CLOSED',
      viewerDidAuthor: change.author === world.me,
      author: { __typename: 'User', login: change.author },
      repository: { nameWithOwner: change.repository },
      headRefName: change.sourceBranch,
      baseRefName: change.targetBranch,
      headRefOid: change.headCommit,
      isCrossRepository: change.fromFork,
      baseRefOid: change.baseCommit,
      additions: change.files.reduce((sum, file) => sum + file.additions, 0),
      deletions: change.files.reduce((sum, file) => sum + file.deletions, 0),
      changedFiles: change.files.length,
      statusCheckRollup: () =>
        world.mayReadDetails
          ? state && { state }
          : fail('FORBIDDEN', 'Resource not accessible by personal access token'),
      mergeable:
        change.conflicts === null ? 'UNKNOWN' : change.conflicts ? 'CONFLICTING' : 'MERGEABLE',
      latestOpinionatedReviews: () => ({
        nodes: [
          ...changesRequestedIn(change).map(({ by }) => ({ by, state: 'CHANGES_REQUESTED' })),
          ...approvalsOf(change).by.map((by) => ({ by, state: 'APPROVED' })),
        ].map(({ by, state }) => ({
          id: `R_${by}`,
          state,
          author: { __typename: 'User', login: by },
        })),
      }),
      reviewDecision:
        change.approvalsNeeded === 0
          ? null
          : approvalsOf(change).enough
            ? 'APPROVED'
            : 'REVIEW_REQUIRED',
      commits: ({ last }: { last: number }) => ({
        nodes: change.commits.slice(-last).map(({ subject, authoredAt, isMerge }) => ({
          commit: {
            messageHeadline: subject,
            authoredDate: authoredAt,
            parents: { totalCount: isMerge ? 2 : 1 },
          },
        })),
      }),
      reviewRequests: () => ({
        nodes: change.requests
          .filter((request) => request.open)
          .map(({ reviewer }) => ({ requestedReviewer: () => reviewerNode(reviewer) })),
      }),
      timelineItems: () => ({
        nodes: change.requests.map(({ reviewer, at }) => ({
          __typename: 'ReviewRequestedEvent',
          createdAt: at,
          requestedReviewer: () => reviewerNode(reviewer),
        })),
      }),
      reviews: ({
        states,
        author,
        first,
        after,
      }: Paging & { states?: string[]; author?: string }) =>
        reviewsOf(change, states, author, first, after),
      reviewThreads: ({ first, after }: Paging) =>
        pageOf(
          change.notes
            .filter(({ answers, place }) => answers === null && place.kind !== 'change')
            .map((note) =>
              threadNode(
                change,
                [note, ...change.notes.filter(({ answers }) => answers === note.id)],
                'SUBMITTED',
              ),
            ),
          first,
          after,
        ),
      comments: ({ first, after }: Paging) =>
        pageOf(
          change.notes.filter(({ place }) => place.kind === 'change').map(commentNode(change)),
          first,
          after,
        ),
    };
  }

  function reviewsOf(
    change: WorldChange,
    states: string[] | undefined,
    author: string | undefined,
    first: number | undefined,
    after: string | undefined,
  ) {
    if (states?.includes('PENDING')) {
      return { nodes: change.pendingReview ? [pendingNode(change)] : [] };
    }
    const reviews = change.reviews
      .filter((review) => !author || review.author === author)
      .map((review, index) => ({
        id: `PRR_done_${index}`,
        body: '',
        createdAt: change.updatedAt,
        url: `https://github.com/${change.repository}/pull/${change.number}`,
        viewerDidAuthor: review.author === world.me,
        author: { __typename: 'User', login: review.author },
        state: reviewStates[review.verdict],
        commit: { oid: review.commit },
      }));
    return first ? pageOf(reviews, first, after) : { nodes: reviews.slice(-1) };
  }

  function threadNode(
    change: WorldChange,
    notes: Pick<WorldNote, 'id' | 'author' | 'body' | 'at' | 'place' | 'outdated' | 'resolved'>[],
    state: string,
  ) {
    const [first] = notes;
    const place = first?.place;
    if (!first || !place || place.kind === 'change') throw new Error('Not a thread');
    const lines =
      place.kind === 'lines'
        ? { line: place.end, startLine: place.start === place.end ? null : place.start }
        : { line: null, startLine: null };
    return {
      id: `PRRT_${first.id}`,
      path: place.path,
      isOutdated: first.outdated,
      isResolved: first.resolved,
      subjectType: place.kind === 'file' ? 'FILE' : 'LINE',
      diffSide: place.kind === 'lines' && place.side === 'old' ? 'LEFT' : 'RIGHT',
      line: first.outdated ? null : lines.line,
      startLine: first.outdated ? null : lines.startLine,
      originalLine: lines.line,
      originalStartLine: lines.startLine,
      comments: () => ({
        nodes: notes.map((note) => ({ ...commentNode(change)(note), state })),
      }),
    };
  }

  function commentNode(change: WorldChange) {
    return ({ id, author, body, at }: Pick<WorldNote, 'id' | 'author' | 'body' | 'at'>) => ({
      id: `C_${id}`,
      body,
      createdAt: at,
      url: `https://github.com/${change.repository}/pull/${change.number}#c${id}`,
      viewerDidAuthor: author === world.me,
      author: { __typename: 'User', login: author },
    });
  }

  async function answerQuery(request: Request): Promise<Response> {
    const { query, variables } = (await request.json()) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const nodes = countNodes(parse(query));
    if (nodes > mostNodes) {
      const [asked, most] = [nodes, mostNodes].map((count) => count.toLocaleString('en-US'));
      const message = `This query requests up to ${asked} possible nodes which exceeds the maximum limit of ${most}.`;
      return Response.json({ errors: [{ type: 'MAX_NODE_LIMIT_EXCEEDED', message }] });
    }
    const result = await graphql({
      schema,
      source: query,
      rootValue: root,
      variableValues: variables,
    });
    const errors = result.errors?.map((error) => {
      const type =
        error.originalError instanceof GithubError ? error.originalError.type : undefined;
      if (!type) throw error;
      return { type, path: error.path, message: error.message };
    });
    return Response.json({ data: result.data, ...(errors ? { errors } : {}) });
  }

  function answerFiles(url: URL, repository: string, number: number): Response {
    const change = findWorldChange(world, { repository, number });
    if (!change) return notFound();
    const perPage = Number(url.searchParams.get('per_page') ?? 30);
    const page = Number(url.searchParams.get('page') ?? 1);
    const files = change.files.slice((page - 1) * perPage, page * perPage).map((file) => {
      const isTooLarge = file.omitted === 'too_large';
      return {
        sha: file.blob ?? 'bbcd538c8e72b8c175046e27cc8f907076331401',
        filename: file.path,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        changes: isTooLarge ? 9_000 : file.additions + file.deletions,
        ...(file.patch === null ? {} : { patch: file.patch }),
        ...(file.oldPath === file.path ? {} : { previous_filename: file.oldPath }),
      };
    });
    const hasMore = page * perPage < change.files.length;
    const next = `<${url.origin}${url.pathname}?page=${page + 1}>; rel="next"`;
    return Response.json(files, hasMore ? { headers: { link: next } } : {});
  }

  return serveWorld(world, token, (request, url) => {
    if (url.pathname === '/graphql') return answerQuery(request);
    const owner = /^\/orgs\/([^/]+)\/repos$/.exec(url.pathname)?.[1];
    if (owner || url.pathname === '/user/repos') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const perPage = Number(url.searchParams.get('per_page') ?? 30);
      const names = [...world.repositories.keys()].filter((name) =>
        owner ? name.startsWith(`${owner}/`) : world.listsOrganizations,
      );
      if (owner && names.length === 0) return notFound();
      const repositories = names
        .slice((page - 1) * perPage, page * perPage)
        .map((name) => ({ full_name: name, archived: false }));
      const next = `<${url.origin}${url.pathname}?page=${page + 1}>; rel="next"`;
      return Response.json(
        repositories,
        page * perPage < names.length ? { headers: { link: next } } : {},
      );
    }
    const files = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/files$/.exec(url.pathname);
    if (files) return answerFiles(url, files[1] ?? '', Number(files[2]));
    const contents = /^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(url.pathname);
    const path = decodeURIComponent(contents?.[2] ?? '');
    const text = world.repositories
      .get(contents?.[1] ?? '')
      ?.files.get(`${url.searchParams.get('ref')}:${path}`);
    return text === undefined ? notFound() : new Response(text);
  });
}

function notFound(): Response {
  return Response.json({ message: 'Not Found' }, { status: 404 });
}

class GithubError extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

function fail(type: string, message: string): never {
  throw new GithubError(type, message);
}

function idOf({ repository, number }: WorldChange): string {
  return `PR_${repository}_${number}`;
}

function placeOf({ subjectType, path, side, line = 0, startLine }: ThreadInput): Place {
  if (subjectType === 'FILE') return { kind: 'file', path };
  return {
    kind: 'lines',
    path,
    side: side === 'LEFT' ? 'old' : 'new',
    start: startLine ?? line,
    end: line,
  };
}
