import type {
  FollowUpOutput,
  FollowUpRequest,
  MachineExecutor,
  ReviewEngine,
  ReviewEngineResult,
  ReviewOutput,
  ReviewRequest,
  RunningCommand,
} from '@eng/core';
import { buildFollowUpCommand, buildReviewCommand } from './command';
import { buildFollowUpPrompt, buildReviewPrompt } from './prompt';
import { claudeReviewOutputSchema, normaliseFindings } from './schema';
import { isSessionUnavailable, readClaudeStream } from './stream';
import { createWorktreeManager } from './worktree';

export interface ClaudeEngineOptions {
  /** Executable name or path on the machine. Defaults to `claude`. */
  program?: string;
}

/** Runs headless, strictly read-only Claude Code reviews and follow-ups over `MachineExecutor`. */
export function createClaudeReviewEngine(
  executor: MachineExecutor,
  options: ClaudeEngineOptions = {},
): ReviewEngine {
  const program = options.program ?? 'claude';
  const worktrees = createWorktreeManager(executor);
  const running = new Map<string, RunningCommand>();
  const cancelled = new Set<string>();

  async function review(request: ReviewRequest): Promise<ReviewEngineResult<ReviewOutput>> {
    const { reviewId, workspaceId, machine, checkoutFolder, headCommit, onProgress } = request;
    const prepared = await worktrees.acquire(
      { machine, workspaceId, reviewId, checkoutFolder, headCommit },
      onProgress,
    );
    if (!prepared.ok) return prepared;
    const { home, worktreeDir, release } = prepared.value;

    try {
      if (cancelled.has(reviewId)) return { ok: false, problem: { kind: 'cancelled' } };

      const command = buildReviewCommand({
        program,
        worktreeDir,
        pluginDir: `${home}/${request.libraryFolder}`,
        claudeConfigDir: request.claudeFolder ? `${home}/${request.claudeFolder}` : undefined,
        rulesText: request.rulesText,
      });
      const started = await executor.stream(machine, command);
      if (!started.ok) return { ok: false, problem: { kind: 'machine', problem: started.problem } };
      const proc = started.value;
      running.set(reviewId, proc);

      if (cancelled.has(reviewId)) {
        proc.stop();
        await proc.ended;
        return { ok: false, problem: { kind: 'cancelled' } };
      }

      const prompt = buildReviewPrompt(request);
      const reading = readClaudeStream(proc.output, { onProgress });
      await proc.write(prompt);
      proc.endInput();

      const [outcome, ended] = await Promise.all([reading, proc.ended]);
      if (cancelled.has(reviewId)) return { ok: false, problem: { kind: 'cancelled' } };
      if (!ended.ok) return { ok: false, problem: { kind: 'machine', problem: ended.problem } };
      if (ended.value.exitCode !== 0 || outcome.isError) {
        const message =
          outcome.errorText ??
          (ended.value.errors.trim() || `Claude exited with code ${ended.value.exitCode}.`);
        return { ok: false, problem: { kind: 'failed', message } };
      }

      const rawOutput =
        outcome.structuredOutput ?? parseJson(outcome.resultText ?? outcome.assistantText);
      const parsed = claudeReviewOutputSchema.safeParse(rawOutput);
      if (!parsed.success) {
        return {
          ok: false,
          problem: {
            kind: 'failed',
            message:
              'Claude returned a review in an unexpected format. Try running the review again.',
          },
        };
      }

      return {
        ok: true,
        value: {
          sessionId: outcome.sessionId,
          summary: parsed.data.summary,
          verdict: parsed.data.verdict,
          ticketCoverage: parsed.data.ticketCoverage,
          findings: normaliseFindings(parsed.data.findings),
        },
      };
    } finally {
      running.delete(reviewId);
      cancelled.delete(reviewId);
      await release();
    }
  }

  async function followUp(request: FollowUpRequest): Promise<ReviewEngineResult<FollowUpOutput>> {
    const {
      turnId,
      reviewId,
      workspaceId,
      machine,
      checkoutFolder,
      headCommit,
      sessionId,
      onChunk,
    } = request;
    const prepared = await worktrees.acquire({
      machine,
      workspaceId,
      reviewId,
      checkoutFolder,
      headCommit,
    });
    if (!prepared.ok) return prepared;
    const { home, worktreeDir, release } = prepared.value;

    try {
      if (cancelled.has(turnId)) return { ok: false, problem: { kind: 'cancelled' } };

      const command = buildFollowUpCommand({
        program,
        worktreeDir,
        pluginDir: `${home}/${request.libraryFolder}`,
        claudeConfigDir: request.claudeFolder ? `${home}/${request.claudeFolder}` : undefined,
        rulesText: request.rulesText,
        sessionId,
      });
      const started = await executor.stream(machine, command);
      if (!started.ok) return { ok: false, problem: { kind: 'machine', problem: started.problem } };
      const proc = started.value;
      running.set(turnId, proc);

      if (cancelled.has(turnId)) {
        proc.stop();
        await proc.ended;
        return { ok: false, problem: { kind: 'cancelled' } };
      }

      const prompt = buildFollowUpPrompt(request);
      const reading = readClaudeStream(proc.output, { onChunk });
      await proc.write(prompt);
      proc.endInput();

      const [outcome, ended] = await Promise.all([reading, proc.ended]);
      if (cancelled.has(turnId)) return { ok: false, problem: { kind: 'cancelled' } };
      if (!ended.ok) return { ok: false, problem: { kind: 'machine', problem: ended.problem } };
      if (ended.value.exitCode !== 0 || outcome.isError) {
        const combined = [outcome.errorText, ended.value.errors.trim()].filter(Boolean).join(' ');
        if (isSessionUnavailable(combined)) {
          return {
            ok: false,
            problem: {
              kind: 'session_unavailable',
              message:
                'The review conversation is no longer available on this machine. Run a new AI review to ask follow-ups.',
            },
          };
        }
        return {
          ok: false,
          problem: {
            kind: 'failed',
            message: combined || `Claude exited with code ${ended.value.exitCode}.`,
          },
        };
      }

      const text = (outcome.assistantText || outcome.resultText || '').trim();
      if (text === '') {
        return {
          ok: false,
          problem: {
            kind: 'failed',
            message: 'Claude returned an empty answer. Try asking again.',
          },
        };
      }
      return { ok: true, value: { text } };
    } finally {
      running.delete(turnId);
      cancelled.delete(turnId);
      await release();
    }
  }

  async function cancel(runId: string): Promise<void> {
    cancelled.add(runId);
    const proc = running.get(runId);
    if (proc) proc.stop();
  }

  return { review, followUp, cancel };
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}
