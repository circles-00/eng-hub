import { type ReviewTool, reviewToolNames } from '@eng/contracts';
import type {
  Command,
  MachineExecutor,
  ReviewEngine,
  ReviewEngineResult,
  ReviewRun,
  RunningCommand,
} from '@eng/core';
import { boxCommand, boxFiles, boxHome, forgetOldConversations, readerCommand } from './box';
import { explainFailure, explainOverdue } from './failure';
import { whileConnected } from './launch';
import {
  buildFollowUpPrompt,
  buildInstructions,
  buildReviewPrompt,
  withoutMentions,
} from './prompt';
import { readReviewOutput, reviewOutputJsonSchema } from './schema';
import { readStream } from './stream';
import type { Job, Outcome, Report, Tool } from './tool';
import { tools } from './tools';
import { createWorktrees, hubFolder, machineFailed } from './worktree';

interface Running {
  cancelled: boolean;
  process: RunningCommand | undefined;
}

interface Task extends Report, Pick<Job, 'prompt' | 'schema' | 'sessionId'> {
  runId: string;
  limitMs: number;
}

/** Long enough for the largest changes. Without it, one that hangs keeps others waiting. */
const defaultLimits = { reviewMs: 60 * 60_000, followUpMs: 15 * 60_000 };

const wasCancelled = { ok: false, problem: { kind: 'cancelled' } } as const;

const failed = (message: string) => ({ ok: false, problem: { kind: 'failed', message } }) as const;

/** Coding tools without a screen that can only read, over SSH or on the hub's own computer. */
export function createReviewEngine(
  executor: MachineExecutor,
  { programs = {}, limits = defaultLimits }: EngineOptions = {},
): ReviewEngine {
  const worktrees = createWorktrees(executor);
  const running = new Map<string, Running>();

  function toolOf({ tool }: ReviewRun): Tool | undefined {
    const known = tools[tool];
    return known && { ...known, program: programs[tool] ?? known.program };
  }

  async function runTool(
    tool: Tool,
    run: ReviewRun,
    task: Task,
  ): Promise<ReviewEngineResult<Outcome>> {
    const { runId, limitMs, onProgress } = task;
    const { machine } = run;
    const state: Running = { cancelled: false, process: undefined };
    running.set(runId, state);
    try {
      const prepared = await worktrees.acquire(run, {
        onProgress,
        isCancelled: () => state.cancelled,
        onProcess: (process) => {
          state.process = process;
          if (state.cancelled) process?.stop();
        },
      });
      if (!prepared.ok) return state.cancelled ? wasCancelled : prepared;
      const { home, folder, release } = prepared.value;
      try {
        const library = `${home}/${run.library.folder}`;
        const job: Job = { ...task, run, home, checkout: folder, library };
        const launch = await prepare(tool, job, runId);
        if (!launch.ok) return state.cancelled ? wasCancelled : launch;
        if (state.cancelled) return wasCancelled;
        const { command, input } = launch.value;
        const inputFile = `${folder}.prompt-${runId}`;
        const started = await executor.stream(
          machine,
          whileConnected(command, { input, inputFile }),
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
        const outcome = await readStream(output, tool.openReader(task, folder));
        const end = await ended;
        clearTimeout(timer);
        endInput();
        if (state.cancelled) return wasCancelled;
        if (isOverdue) return { ok: false, problem: explainOverdue(tool, machine.device, limitMs) };
        if (!end.ok) return machineFailed(end.problem);
        const { exitCode, errors } = end.value;
        if (exitCode === 0 && outcome.error === null) return { ok: true, value: outcome };
        const said = outcome.error || errors;
        return { ok: false, problem: explainFailure(tool, machine.device, exitCode, said) };
      } finally {
        await release();
      }
    } finally {
      running.delete(runId);
    }
  }

  async function prepare(
    tool: Tool,
    job: Job,
    runId: string,
  ): Promise<ReviewEngineResult<{ command: Command; input: string }>> {
    const { run, home, checkout, library, prompt } = job;
    if (!tool.boxed) {
      const { program } = tool;
      const command = { program, args: tool.args(job), env: tool.env(job), folder: checkout };
      return { ok: true, value: { command, input: prompt } };
    }

    const { workspaceId, reviewId, machine } = run;
    const place = `${workspaceId}/review-worktrees/${reviewId}.runs/${runId}`;
    const files = `${home}/${hubFolder}/${place}`;
    const { args, input, settings } = tool.launch(job, {
      reader: readerCommand(files, checkout, library),
      folder: boxHome,
      instructions: buildInstructions(run.library, { readers: tool.readers, checkout, library }),
    });
    const written = await executor.writeFolder(machine, place, boxFiles(settings));
    if (!written.ok) return machineFailed(written.problem);

    const conversations = `${home}/${hubFolder}/${workspaceId}/review-conversations`;
    const kept = `${conversations}/${tool.tool}-${reviewId}`;
    // A question goes on from a copy, so that several can be asked at once and each about the review.
    const [state, copyOf] = job.sessionId ? [`${files}.home`, kept] : [kept, null];
    if (!copyOf) {
      const tidied = await executor.run(machine, forgetOldConversations(conversations));
      if (!tidied.ok) return machineFailed(tidied.problem);
    }
    const command = boxCommand({ tool, state, copyOf, files, checkout, library, args });
    return { ok: true, value: { command, input } };
  }

  return {
    async review(request) {
      const tool = toolOf(request);
      if (!tool) return failed(notOffered(request.tool));
      const ran = await runTool(tool, request, {
        runId: request.reviewId,
        prompt: withoutMentions(buildReviewPrompt(request)),
        schema: reviewOutputJsonSchema,
        sessionId: null,
        limitMs: limits.reviewMs,
        onProgress: request.onProgress,
      });
      if (!ran.ok) return ran;
      const { structuredOutput, sessionId, model } = ran.value;
      const output = readReviewOutput(structuredOutput);
      if (!output) {
        const name = reviewToolNames[tool.tool];
        return failed(`${name} returned the review in an unexpected form. Run it again.`);
      }
      const notGiven = tool.boxed
        ? request.library.skills.flatMap((skill) => skill.otherFiles)
        : [];
      return { ok: true, value: { ...output, sessionId, model, notGiven } };
    },

    async followUp(request) {
      const tool = toolOf(request);
      if (!tool) return failed(notOffered(request.tool));
      const ran = await runTool(tool, request, {
        runId: request.turnId,
        prompt: withoutMentions(buildFollowUpPrompt(request, tool.readers)),
        schema: null,
        sessionId: request.sessionId,
        limitMs: limits.followUpMs,
        onChunk: request.onChunk,
      });
      if (!ran.ok) return ran;
      const text = ran.value.resultText?.trim();
      if (text) return { ok: true, value: { text } };
      return failed(`${reviewToolNames[tool.tool]} gave an empty answer. Ask again.`);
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

interface EngineOptions {
  /** Other programs than the usual ones. */
  programs?: Partial<Record<ReviewTool, string>>;
  limits?: typeof defaultLimits;
}

const notOffered = (tool: ReviewTool) => `The hub can't review with ${reviewToolNames[tool]} yet.`;
