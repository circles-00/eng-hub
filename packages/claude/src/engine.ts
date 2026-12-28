import type {
  MachineExecutor,
  ReviewEngine,
  ReviewEngineResult,
  ReviewRun,
  RunningCommand,
} from '@eng/core';
import { claudeCommand } from './command';
import { explainFailure, explainOverdue } from './failure';
import { buildFollowUpPrompt, buildReviewPrompt, withoutMentions } from './prompt';
import { readReviewOutput, reviewOutputJsonSchema } from './schema';
import { readClaudeStream, type StreamCallbacks, type StreamOutcome } from './stream';
import { createWorktrees, machineFailed } from './worktree';

interface Running {
  cancelled: boolean;
  process: RunningCommand | undefined;
}

interface Prompted extends StreamCallbacks {
  runId: string;
  prompt: string;
  extra: readonly string[];
  limitMs: number;
}

/** Long enough for the largest changes. Without it, one that hangs keeps others waiting. */
const defaultLimits = { reviewMs: 60 * 60_000, followUpMs: 15 * 60_000 };

const wasCancelled = { ok: false, problem: { kind: 'cancelled' } } as const;

/** Headless Claude Code that can only read, over SSH or on the hub's own computer. */
export function createClaudeReviewEngine(
  executor: MachineExecutor,
  { program = 'claude', limits = defaultLimits } = {},
): ReviewEngine {
  const worktrees = createWorktrees(executor);
  const running = new Map<string, Running>();

  async function runClaude(
    run: ReviewRun,
    { runId, prompt, extra, limitMs, onProgress, onChunk }: Prompted,
  ): Promise<ReviewEngineResult<StreamOutcome>> {
    const state: Running = { cancelled: false, process: undefined };
    running.set(runId, state);
    try {
      const prepared = await worktrees.acquire(run, onProgress);
      if (!prepared.ok) return state.cancelled ? wasCancelled : prepared;
      const { home, folder, release } = prepared.value;
      try {
        if (state.cancelled) return wasCancelled;
        const { machine, libraryFolder, claudeFolder } = run;
        const input = withoutMentions(prompt);
        const started = await executor.stream(
          machine,
          claudeCommand({
            program,
            worktree: folder,
            promptFile: `${folder}.prompt-${runId}`,
            prompt: input,
            library: `${home}/${libraryFolder}`,
            claudeFolder: claudeFolder && `${home}/${claudeFolder}`,
            extra,
          }),
        );
        if (!started.ok) return machineFailed(started.problem);
        const { output, write, stop, endInput, ended } = started.value;
        state.process = started.value;
        if (state.cancelled) stop();
        // When it ended before it read everything, how it ended tells more.
        write(input).catch(() => {});
        let isOverdue = false;
        const timer = setTimeout(() => {
          isOverdue = true;
          stop();
        }, limitMs);
        const outcome = await readClaudeStream(output, folder, { onProgress, onChunk });
        const end = await ended;
        clearTimeout(timer);
        endInput();
        if (state.cancelled) return wasCancelled;
        if (isOverdue) {
          return { ok: false, problem: explainOverdue(machine.device, limitMs) };
        }
        if (!end.ok) return machineFailed(end.problem);
        const { exitCode, errors } = end.value;
        if (exitCode === 0 && outcome.error === null) return { ok: true, value: outcome };
        const problem = explainFailure(machine.device, exitCode, outcome.error || errors);
        return { ok: false, problem };
      } finally {
        await release();
      }
    } finally {
      running.delete(runId);
    }
  }

  return {
    async review(request) {
      const ran = await runClaude(request, {
        runId: request.reviewId,
        prompt: buildReviewPrompt(request),
        extra: ['--json-schema', JSON.stringify(reviewOutputJsonSchema)],
        limitMs: limits.reviewMs,
        onProgress: request.onProgress,
      });
      if (!ran.ok) return ran;
      const output = readReviewOutput(ran.value.structuredOutput);
      if (output) return { ok: true, value: { ...output, sessionId: ran.value.sessionId } };
      const message = 'Claude returned the review in an unexpected form. Run it again.';
      return { ok: false, problem: { kind: 'failed', message } };
    },

    async followUp(request) {
      const ran = await runClaude(request, {
        runId: request.turnId,
        prompt: buildFollowUpPrompt(request),
        extra: ['--resume', request.sessionId, '--fork-session', '--include-partial-messages'],
        limitMs: limits.followUpMs,
        onChunk: request.onChunk,
      });
      if (!ran.ok) return ran;
      const text = ran.value.resultText?.trim();
      if (text) return { ok: true, value: { text } };
      const message = 'Claude gave an empty answer. Ask again.';
      return { ok: false, problem: { kind: 'failed', message } };
    },

    async cancel(runId) {
      const state = running.get(runId);
      if (!state) return;
      state.cancelled = true;
      state.process?.stop();
    },

    cleanUp: worktrees.remove,
  };
}
