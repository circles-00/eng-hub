import type { FoundTool, ReviewModel, ReviewTool } from '@eng/contracts';
import type {
  FollowUpOutput,
  FollowUpRequest,
  MachineProblem,
  ReviewEngine,
  ReviewEngineProblem,
  ReviewEngineResult,
  ReviewOutput,
  ReviewRequest,
  ReviewTools,
  TicketDetail,
  TicketReader,
} from '@eng/core';

export interface FakeReviewPlan {
  steps?: string[];
  output?: Partial<ReviewOutput>;
  problem?: ReviewEngineProblem;
  /** When true, waits until `release()` or `cancel()` is called before finishing. */
  hold?: boolean;
}

export interface FakeFollowUpPlan {
  chunks?: string[];
  problem?: ReviewEngineProblem;
  /** Waits after the chunks. */
  hold?: boolean;
}

/** In-memory ReviewEngine for unit, hub, and e2e tests. */
export function createFakeReviewEngine() {
  const reviewRequests: ReviewRequest[] = [];
  const followUpRequests: FollowUpRequest[] = [];
  const cleanedUp: string[] = [];
  const cancelled = new Set<string>();
  const released = new Set<string>();
  let releaseAll = false;
  const pending = new Map<string, () => void>();
  let nextReview: FakeReviewPlan | ((request: ReviewRequest) => FakeReviewPlan) = {};
  let nextFollowUp: FakeFollowUpPlan | ((request: FollowUpRequest) => FakeFollowUpPlan) = {};
  let sessions = new Set<string>();
  let counter = 0;

  function waitForRelease(runId: string): Promise<void> {
    if (cancelled.has(runId) || released.has(runId) || releaseAll) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    pending.set(runId, resolve);
    return promise.finally(() => pending.delete(runId));
  }

  const engine: ReviewEngine = {
    async review(request): Promise<ReviewEngineResult<ReviewOutput>> {
      reviewRequests.push(request);
      const plan = typeof nextReview === 'function' ? nextReview(request) : nextReview;
      for (const step of plan.steps ?? ['Inspecting changed files']) {
        if (cancelled.has(request.reviewId)) return { ok: false, problem: { kind: 'cancelled' } };
        request.onProgress(step);
      }
      if (plan.hold) await waitForRelease(request.reviewId);
      if (cancelled.has(request.reviewId)) return { ok: false, problem: { kind: 'cancelled' } };
      if (plan.problem) return { ok: false, problem: plan.problem };

      counter += 1;
      const sessionId =
        plan.output?.sessionId === undefined ? `session-${counter}` : plan.output.sessionId;
      if (sessionId) sessions.add(sessionId);

      const ticketCoverage =
        plan.output?.ticketCoverage !== undefined
          ? plan.output.ticketCoverage
          : request.ticket
            ? {
                ticketKey: request.ticket.key,
                ticketTitle: request.ticket.title,
                requirements: [
                  {
                    requirement: request.ticket.title,
                    status: 'met' as const,
                    note: 'Implemented in this change.',
                  },
                ],
              }
            : null;

      return {
        ok: true,
        value: {
          sessionId,
          model: plan.output?.model ?? request.model,
          notGiven: plan.output?.notGiven ?? [],
          summary: plan.output?.summary ?? 'Reviewed the change against the checkout.',
          verdict: plan.output?.verdict ?? 'comment',
          ticketCoverage,
          findings: plan.output?.findings ?? [],
          unreadable: plan.output?.unreadable ?? 0,
        },
      };
    },

    async followUp(request): Promise<ReviewEngineResult<FollowUpOutput>> {
      followUpRequests.push(request);
      const plan = typeof nextFollowUp === 'function' ? nextFollowUp(request) : nextFollowUp;
      if (plan.problem) return { ok: false, problem: plan.problem };
      if (!sessions.has(request.sessionId)) {
        return {
          ok: false,
          problem: {
            kind: 'session_unavailable',
            message: 'The review conversation is no longer available on this machine.',
          },
        };
      }
      const chunks = plan.chunks ?? [`Answer to: ${request.question}`];
      for (const chunk of chunks) {
        if (cancelled.has(request.turnId)) return { ok: false, problem: { kind: 'cancelled' } };
        request.onChunk(chunk);
      }
      if (plan.hold) await waitForRelease(request.turnId);
      if (cancelled.has(request.turnId)) return { ok: false, problem: { kind: 'cancelled' } };
      return { ok: true, value: { text: chunks.join('') } };
    },

    async cancel(runId): Promise<void> {
      cancelled.add(runId);
      pending.get(runId)?.();
    },

    async cleanUp(run): Promise<void> {
      cleanedUp.push(run.reviewId);
    },
  };

  return {
    engine,
    cleanedUp,
    reviewRequests,
    followUpRequests,
    setReview(plan: FakeReviewPlan | ((request: ReviewRequest) => FakeReviewPlan)) {
      releaseAll = false;
      nextReview = plan;
    },
    setFollowUp(plan: FakeFollowUpPlan | ((request: FollowUpRequest) => FakeFollowUpPlan)) {
      releaseAll = false;
      nextFollowUp = plan;
    },
    expireSessions() {
      sessions = new Set();
    },
    release(runId?: string) {
      if (runId) {
        released.add(runId);
        pending.get(runId)?.();
        return;
      }
      releaseAll = true;
      for (const resolve of [...pending.values()]) resolve();
    },
  };
}

/** In-memory ReviewTools for unit, hub, and e2e tests. */
export function createFakeReviewTools(initial?: {
  found?: FoundTool[];
  models?: Partial<Record<ReviewTool, ReviewModel[]>>;
}) {
  let found: FoundTool[] = initial?.found ?? [
    {
      tool: 'claude',
      path: '/usr/local/bin/claude',
      version: '2.1.358',
      signedIn: true,
      canReview: true,
      problem: null,
    },
    {
      tool: 'codex',
      path: '/usr/local/bin/codex',
      version: '0.179.0',
      signedIn: true,
      canReview: true,
      problem: null,
    },
    {
      tool: 'agy',
      path: '/usr/local/bin/agy',
      version: '1.6.4',
      signedIn: true,
      canReview: true,
      problem: null,
    },
  ];
  const modelsByTool = new Map<ReviewTool, ReviewModel[]>(
    Object.entries(
      initial?.models ?? {
        claude: [
          { id: 'sonnet', name: 'Claude Sonnet', efforts: ['low', 'medium', 'high'] },
          { id: 'haiku', name: 'Claude Haiku', efforts: ['low', 'medium', 'high'] },
        ],
        codex: [{ id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', efforts: ['low', 'medium', 'high'] }],
        agy: [{ id: 'gemini-4-neon-low', name: 'Gemini Neon (Low)', efforts: [] }],
      },
    ) as [ReviewTool, ReviewModel[]][],
  );
  let findProblem: MachineProblem | null = null;
  let modelsProblem: ReviewEngineProblem | null = null;
  let usageProbeText = '';

  const reviewTools: ReviewTools = {
    async find() {
      if (findProblem) return { ok: false, problem: findProblem };
      return { ok: true, value: found };
    },
    async models(_machine, tool) {
      if (modelsProblem) return { ok: false, problem: modelsProblem };
      return { ok: true, value: modelsByTool.get(tool) ?? [] };
    },
    async probeUsage() {
      if (findProblem) return { ok: false, problem: findProblem };
      return { ok: true, value: usageProbeText };
    },
  };

  return {
    reviewTools,
    setFound(next: FoundTool[]) {
      findProblem = null;
      found = next;
    },
    setUsageProbe(text: string) {
      usageProbeText = text;
    },
    setModels(tool: ReviewTool, next: ReviewModel[]) {
      modelsProblem = null;
      modelsByTool.set(tool, next);
    },
    failFind(problem: MachineProblem) {
      findProblem = problem;
    },
    failModels(problem: ReviewEngineProblem) {
      modelsProblem = problem;
    },
  };
}

/** In-memory TicketReader for tests. */
export function createFakeTicketReader(initial: readonly TicketDetail[] = []) {
  const tickets = new Map(initial.map((ticket) => [ticket.key.toUpperCase(), ticket]));
  const reader: TicketReader = {
    async read(_workspace, key) {
      return tickets.get(key.toUpperCase()) ?? null;
    },
  };
  return {
    reader,
    set(ticket: TicketDetail) {
      tickets.set(ticket.key.toUpperCase(), ticket);
    },
    clear() {
      tickets.clear();
    },
  };
}
