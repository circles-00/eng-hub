import type {
  CommentToPost,
  Forge,
  ForgeChange,
  ForgeProblem,
  ForgeResult,
  ForgeThread,
  PostingResult,
  ReviewToPost,
} from '@eng/core';
import {
  addNote,
  approvalsOf,
  changesRequestedIn,
  type ForgeWorld,
  findWorldChange,
  isInDiff,
  nextWorldId,
  publishReview,
  takeStep,
  type WorldChange,
} from './forge-world';

const problems: Record<string, ForgeProblem> = {
  token_refused: { kind: 'token_refused', message: 'The forge refused the token.' },
  rate_limited: {
    kind: 'rate_limited',
    message: 'The forge asked the hub to slow down.',
    retryAt: '2026-01-05T09:10:00.000Z',
  },
  down: { kind: 'unreachable', message: 'The forge did not answer.' },
  not_found: { kind: 'not_found', message: 'The forge found nothing here.' },
};

const down = { kind: 'unreachable', message: 'The forge did not answer.' } as const;

export function createFakeForge(world: ForgeWorld): Forge {
  function answer<Value>(read: () => Value | undefined): Promise<ForgeResult<Value>> {
    const value = world.outage ? undefined : read();
    const problem = problems[world.outage ?? 'not_found'] ?? down;
    return Promise.resolve(value === undefined ? { ok: false, problem } : { ok: true, value });
  }

  const listWhere = (isWanted: (change: ForgeChange) => boolean) =>
    answer(() =>
      world.changes
        .filter(({ open }) => open)
        .map((change) => toForgeChange(world, change))
        .filter(isWanted),
    );

  return {
    name: 'github',
    whoAmI: () => answer(() => world.me),
    listRepositories: (owner) =>
      answer(() =>
        [...world.repositories.keys()].filter((name) =>
          owner ? name.startsWith(`${owner}/`) : world.listsOrganizations,
        ),
      ),
    findRepository: (wanted) =>
      answer(() => {
        const found = [...world.repositories].find(
          ([name]) => name.toLowerCase() === wanted.toLowerCase(),
        );
        if (!found) return undefined;
        const [repository, { defaultBranch }] = found;
        return { repository, url: `https://forge.example/${repository}`, defaultBranch };
      }),
    listToReview: () =>
      listWhere(({ request, reviewed, mine }) => !mine && !!(request ?? reviewed)),
    listMine: () => listWhere(({ mine }) => mine),
    listOpen: (repository) =>
      answer(() =>
        world.repositories.has(repository)
          ? world.changes
              .filter((change) => change.open && change.repository === repository)
              .map((change) => toForgeChange(world, change))
          : undefined,
      ),
    readChange: (ref) =>
      answer(() => {
        const change = findWorldChange(world, ref);
        return (
          change && {
            ...toForgeChange(world, change),
            description: change.description,
            open: change.open,
            baseCommit: change.baseCommit,
            startCommit: change.baseCommit,
          }
        );
      }),
    readDiff: (ref) =>
      answer(() => {
        const change = findWorldChange(world, ref);
        return change && { files: change.files, complete: true };
      }),
    readThreads: (ref) =>
      answer(() => {
        const change = findWorldChange(world, ref);
        return change && toThreads(world, change);
      }),
    readCommits: (ref) => answer(() => findWorldChange(world, ref)?.commits.slice(-100)),
    readFile: (repository, path, commit) =>
      answer(() => world.repositories.get(repository)?.files.get(`${commit}:${path}`)),

    async postReview(ref, review, { progress, saveProgress }) {
      const change = findWorldChange(world, ref);
      if (!change) return result(review, 'not_posted', problems.not_found);
      const id = Number(progress?.id ?? nextWorldId());
      if (world.published.has(id)) return result(review, 'posted', null);

      const refused = review.comments.filter(({ place }) => !isInDiff(change, toPlace(place)));
      if (refused.length > 0) {
        const problem = { kind: 'refused', message: 'The forge refused some comments.' } as const;
        const comments = Object.fromEntries(
          refused.map((comment) => [comment.id, { state: 'refused', reason: 'Not in the diff.' }]),
        );
        const answered = result(review, 'not_posted', problem);
        return { ...answered, comments: { ...answered.comments, ...comments } } as PostingResult;
      }
      if (change.drafts.length > 0 && !progress) {
        const message = 'You have an unfinished review on the forge.';
        return result(review, 'not_posted', { kind: 'refused', message });
      }

      saveProgress({ id });
      const fate = world.outage ? 'lost_before' : takeStep(world);
      if (fate === 'lost_before') return result(review, 'interrupted', down);
      world.published.add(id);
      const summary = review.summary
        ? [{ id: 'summary', place: { kind: 'change' } as const, body: review.summary }]
        : [];
      for (const { place, body } of [...review.comments, ...summary]) {
        addNote(change, { author: world.me, body, place: toPlace(place) });
      }
      publishReview(world, change, review.verdict);
      return fate ? result(review, 'interrupted', down) : result(review, 'posted', null);
    },

    async stopReview(_ref, review, progress) {
      if (world.outage) return result(review, 'interrupted', down);
      if (world.published.has(Number(progress.id))) return result(review, 'posted', null);
      return result(review, 'not_posted', { kind: 'refused', message: 'Posting was stopped.' });
    },
  };
}

function result(
  { comments }: ReviewToPost,
  outcome: PostingResult['outcome'],
  problem: ForgeProblem | null | undefined,
): PostingResult {
  const state =
    outcome === 'posted' ? { state: 'posted' as const, url: null } : { state: 'waiting' as const };
  return {
    outcome,
    comments: Object.fromEntries(comments.map(({ id }) => [id, state])),
    problem: problem ?? null,
  };
}

function toPlace(place: CommentToPost['place']): WorldChange['notes'][number]['place'] {
  if (place.kind === 'change') return { kind: 'change' };
  if (place.kind === 'file') return { kind: 'file', path: place.path };
  const { path, side, start, end } = place;
  return { kind: 'lines', path, side, start: start[side], end: end[side] };
}

function toForgeChange(world: ForgeWorld, change: WorldChange): ForgeChange {
  const mine = change.requests.filter(
    ({ reviewer }) => reviewer === world.me || world.teams[reviewer]?.includes(world.me),
  );
  const open = mine.filter((request) => request.open);
  const review = change.reviews.findLast(({ author }) => author === world.me);
  return {
    repository: change.repository,
    number: change.number,
    title: change.title,
    author: change.author,
    url: `https://forge.example/${change.repository}/${change.number}`,
    createdAt: change.createdAt,
    updatedAt: change.updatedAt,
    draft: change.draft,
    sourceBranch: change.sourceBranch,
    targetBranch: change.targetBranch,
    headCommit: change.headCommit,
    fromFork: change.fromFork,
    size: {
      files: change.files.length,
      additions: change.files.reduce((sum, { additions }) => sum + additions, 0),
      deletions: change.files.reduce((sum, { deletions }) => sum + deletions, 0),
    },
    checks: world.mayReadDetails ? change.checks : 'unknown',
    conflicts: change.conflicts,
    changesRequested: changesRequestedIn(change),
    approvals: approvalsOf(change),
    mine: change.author === world.me,
    request:
      open.length > 0
        ? {
            at: mine.at(-1)?.at ?? change.createdAt,
            groups: open.flatMap(({ reviewer }) => (reviewer === world.me ? [] : [reviewer])),
          }
        : null,
    reviewed: review ? { commit: review.commit } : null,
  };
}

function toThreads(world: ForgeWorld, change: WorldChange): ForgeThread[] {
  return change.notes
    .filter(({ answers }) => answers === null)
    .map((first) => ({
      id: `thread-${first.id}`,
      place: first.place,
      outdated: first.outdated,
      resolved: first.resolved,
      comments: change.notes
        .filter(({ id, answers }) => id === first.id || answers === first.id)
        .map(({ id, author, body, at }) => ({
          id: String(id),
          author,
          body,
          at,
          url: `https://forge.example/${change.repository}/${change.number}#${id}`,
          mine: author === world.me,
        })),
    }));
}
