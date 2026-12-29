import type { Place, Verdict } from '@eng/contracts';
import type { ChangeRef, ForgeChange, ForgeCommit, ForgeFile } from '@eng/core';
import { findLine, parseHunks } from '@eng/diff';

/** What is on a pretend forge. The fake forge and the HTTP fakes of GitHub and GitLab all use it. */
export interface ForgeWorld {
  me: string;
  /** Team or group name to its members. */
  teams: Record<string, string[]>;
  repositories: Map<string, WorldRepository>;
  /** False for a fine-grained GitHub token, which sees an organization's only when asked by name. */
  listsOrganizations: boolean;
  changes: WorldChange[];
  /** Turned off, the token can't see checks or teams. */
  mayReadDetails: boolean;
  /** Returned instead of an answer, for every request. */
  outage: 'token_refused' | 'rate_limited' | 'down' | undefined;
  /** The number of requests so far that change something or look before doing so. */
  steps: number;
  /** The same without those that only look. GraphQL, which can't be told apart, is left out. */
  writes: number;
  /** Loses the answer to one step, before or after it was carried out. */
  loseAnswer: { step: number; carriedOut: boolean; of?: 'steps' | 'writes' } | undefined;
  /** Reviews that reached the fake forge, which has no other way to recognise one. */
  published: Set<number>;
}

export interface WorldRepository {
  defaultBranch: string;
  /** File contents by commit and path, as `<commit>:<path>`. */
  files: Map<string, string>;
}

export interface WorldNote {
  id: number;
  author: string;
  body: string;
  place: Place;
  at: string;
  /** The first note of the discussion this one answers. */
  answers: number | null;
  headCommit: string;
  resolved: boolean;
  outdated: boolean;
}

export interface WorldChange extends ChangeRef {
  title: string;
  description: string;
  author: string;
  draft: boolean;
  open: boolean;
  createdAt: string;
  updatedAt: string;
  sourceBranch: string;
  targetBranch: string;
  baseCommit: string;
  headCommit: string;
  fromFork: boolean;
  checks: Exclude<ForgeChange['checks'], 'unknown'>;
  conflicts: boolean | null;
  files: ForgeFile[];
  /** Every request ever made. `open` ones are still waiting. */
  requests: { reviewer: string; at: string; open: boolean }[];
  reviews: { author: string; verdict: Verdict; commit: string }[];
  /** How many approvals it needs. */
  approvalsNeeded: number;
  /** From old to new. */
  commits: ForgeCommit[];
  notes: WorldNote[];
  /** What the user wrote but has not published. */
  drafts: { id: number; body: string; place: Place }[];
  /** GitHub keeps drafts in one of these. */
  pendingReview: { id: string; commit: string } | null;
}

let lastId = 1_000;
export function nextWorldId(): number {
  lastId += 1;
  return lastId;
}

export function createForgeWorld(): ForgeWorld {
  return {
    me: 'sam',
    teams: {},
    listsOrganizations: true,
    repositories: new Map([['acme/web', { defaultBranch: 'main', files: new Map() }]]),
    changes: [],
    mayReadDetails: true,
    outage: undefined,
    steps: 0,
    writes: 0,
    loseAnswer: undefined,
    published: new Set(),
  };
}

/** Those whose last word it is. Comments don't take it back. */
function lastSaid({ reviews }: WorldChange, verdict: Verdict): string[] {
  return [...new Set(reviews.map(({ author }) => author))].filter((author) => {
    const last = reviews.findLast(
      (review) => review.author === author && review.verdict !== 'comment',
    );
    return last?.verdict === verdict;
  });
}

export function changesRequestedIn(change: WorldChange) {
  return lastSaid(change, 'request_changes').map((by) => ({
    by,
    askedAgain: change.requests.some(({ open, reviewer }) => open && reviewer === by),
  }));
}

export function approvalsOf(change: WorldChange): ForgeChange['approvals'] {
  const by = lastSaid(change, 'approve');
  return { by, enough: by.length >= change.approvalsNeeded };
}

/** Adds an open change by someone else, with one small file unless told otherwise. */
export function addWorldChange(world: ForgeWorld, values: Partial<WorldChange> = {}): WorldChange {
  const number = values.number ?? world.changes.length + 1;
  const change: WorldChange = {
    repository: 'acme/web',
    number,
    title: `Change ${number}`,
    description: 'What this does.',
    author: 'ana',
    draft: false,
    open: true,
    createdAt: '2026-01-01T09:00:00.000Z',
    updatedAt: '2026-01-02T09:00:00.000Z',
    sourceBranch: `feature-${number}`,
    targetBranch: 'main',
    baseCommit: commitId('base', number),
    headCommit: commitId('head', number),
    fromFork: false,
    checks: 'passed',
    conflicts: false,
    files: [worldFile('src/total.ts', samplePatch)],
    requests: [],
    reviews: [],
    approvalsNeeded: 0,
    commits: [],
    notes: [],
    drafts: [],
    pendingReview: null,
    ...values,
  };
  world.changes.push(change);
  return change;
}

export function commitId(name: string, number: number): string {
  return new Bun.CryptoHasher('sha1').update(`${name}-${number}`).digest('hex');
}

/** Line 2 is replaced, line 3 is new, and lines 1 and 4 are unchanged. */
export const samplePatch = [
  '@@ -1,3 +1,4 @@ total',
  ' export function total(items) {',
  '-  return items.length;',
  '+  const prices = items.map((item) => item.price);',
  '+  return prices.reduce((sum, price) => sum + price);',
  ' }',
].join('\n');

export function worldFile(path: string, patch: string | null, values: Partial<ForgeFile> = {}) {
  const lines = patch === null ? [] : parseHunks(patch).flatMap((hunk) => hunk.lines);
  return {
    path,
    oldPath: path,
    status: 'modified',
    additions: lines.filter(({ kind }) => kind === 'added').length,
    deletions: lines.filter(({ kind }) => kind === 'removed').length,
    oldMode: null,
    newMode: null,
    generated: false,
    patch,
    omitted: null,
    ...values,
  } satisfies ForgeFile;
}

export function requestReview(change: WorldChange, reviewer: string, at: string): void {
  change.requests.push({ reviewer, at, open: true });
}

export function addNote(change: WorldChange, values: Partial<WorldNote> = {}): WorldNote {
  const note: WorldNote = {
    id: nextWorldId(),
    author: 'ana',
    body: 'Why not sum it directly?',
    place: { kind: 'change' },
    at: '2026-01-02T10:00:00.000Z',
    answers: null,
    headCommit: change.headCommit,
    resolved: false,
    outdated: false,
    ...values,
  };
  change.notes.push(note);
  return note;
}

export function findWorldChange(
  world: ForgeWorld,
  { repository, number }: ChangeRef,
): WorldChange | undefined {
  return world.changes.find(
    (change) => change.repository === repository && change.number === number,
  );
}

/** Whether a comment can be put there. */
export function isInDiff(change: WorldChange, place: Place): boolean {
  if (place.kind === 'change') return true;
  const file = change.files.find(({ path }) => path === place.path);
  if (!file) return false;
  if (place.kind === 'file') return true;
  const hunks = parseHunks(file.patch ?? '');
  return [place.start, place.end].every((line) => findLine(hunks, place.side, line));
}

/** What the user has published, for comparing with what should be there. */
export function publishedBy(world: ForgeWorld, change: WorldChange) {
  return {
    notes: change.notes
      .filter(({ author }) => author === world.me)
      .map(({ body, place }) => ({ body, place })),
    verdicts: change.reviews
      .filter(({ author }) => author === world.me)
      .map(({ verdict }) => verdict),
  };
}

export function publishReview(world: ForgeWorld, change: WorldChange, verdict: Verdict): void {
  change.reviews.push({ author: world.me, verdict, commit: change.headCommit });
  for (const request of change.requests) {
    const isMine =
      request.reviewer === world.me || world.teams[request.reviewer]?.includes(world.me);
    if (isMine) request.open = false;
  }
}

/** Counts a step, and says what goes wrong with it. */
export function takeStep(
  world: ForgeWorld,
  isWrite = true,
): 'lost_before' | 'lost_after' | undefined {
  world.steps += 1;
  if (isWrite) world.writes += 1;
  const { step, carriedOut, of = 'steps' } = world.loseAnswer ?? {};
  if (step !== world[of] || (of === 'writes' && !isWrite)) return undefined;
  return carriedOut ? 'lost_after' : 'lost_before';
}
