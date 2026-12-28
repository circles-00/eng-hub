import type { AiReview, FollowUpThread, LiveEvent, Place, Project, Remark } from '@eng/contracts';
import { parseHunks } from '@eng/diff';
import { type LibraryServices, syncLibrary } from '../library/sync';
import { placeOnMachine } from '../machines/machines';
import { machineProblemText, noSuchMachine } from '../machines/problems';
import { newId } from '../new-id';
import type { ForgeFile, OpenForge } from '../ports/forge';
import type { StoredAiReview, StoredDiff, StoredFollowUpThread } from '../ports/records';
import type {
  FollowUpRequest,
  ReviewCommentContext,
  ReviewEngine,
  TicketReader,
} from '../ports/review-engine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange, findProjectForChange, latestAiReview, toAiReview } from './change-state';
import { openChange } from './open-change';
import { addFindings, toRemark } from './remarks';
import { composeReviewRules } from './review-rules';
import { findTicketKey } from './ticket-key';
import { findDiff } from './versions';

const maxSteps = 40;

export interface AiReviewServices {
  engine: ReviewEngine;
  library: LibraryServices;
  openForge: OpenForge;
  ticketReader?: TicketReader | undefined;
  publish?: ((workspaceId: string, event: LiveEvent) => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export interface FollowUpInput {
  reviewId: string;
  threadId?: string | undefined;
  remarkId?: string | null | undefined;
  place?: Place | undefined;
  question: string;
}

/** Runs durable AI reviews and follow-ups, keeping state in each workspace database. */
export function createAiReviewRunner(services: AiReviewServices) {
  const { engine, library, openForge, ticketReader, publish, onError } = services;
  const { clock } = library;
  const runningReviews = new Map<string, Promise<void>>();
  const cancelledReviews = new Set<string>();
  const runningFollowUps = new Map<string, { turnId: string; promise: Promise<void> }>();
  const cancelledTurns = new Set<string>();
  let stopped = false;

  function emit(workspaceId: string, event: LiveEvent) {
    publish?.(workspaceId, event);
  }

  function subjectOf(workspace: WorkspaceContext, changeId: string, machineName: string): string {
    const change = workspace.changes.find(changeId);
    if (!change) return `${changeId} on ${machineName}`;
    const service = workspace.connections.find(change.connectionId)?.service;
    const mark = service === 'gitlab' ? '!' : '#';
    return `${change.listed.repository} ${mark}${change.listed.number} on ${machineName}`;
  }

  /** Marks any in-flight jobs left over from a previous hub process as interrupted. */
  function settle(workspace: WorkspaceContext): void {
    const now = clock.now().toISOString();
    for (const review of workspace.aiReviews.list()) {
      if (review.state !== 'running' || runningReviews.has(review.id)) continue;
      const interrupted: StoredAiReview = {
        ...review,
        state: 'interrupted',
        progress: null,
        problem: 'The hub restarted while this review was running. Start it again when ready.',
        finishedAt: now,
      };
      workspace.atomically(() => {
        workspace.aiReviews.save(interrupted);
        workspace.audit.record(
          'ai_review_interrupted',
          subjectOf(workspace, review.changeId, review.machineName),
        );
      });
    }
    for (const thread of workspace.followUps.list()) {
      if (thread.state !== 'answering' || runningFollowUps.has(thread.id)) continue;
      workspace.followUps.save({
        ...thread,
        state: 'failed',
        streaming: null,
        problem: 'The hub restarted before the answer finished. Send your question again.',
        updatedAt: now,
      });
    }
  }

  function appendStep(review: StoredAiReview, text: string): StoredAiReview {
    const at = clock.now().toISOString();
    const steps = [...review.steps, { at, text }].slice(-maxSteps);
    return { ...review, steps, progress: text };
  }

  function saveReview(workspace: WorkspaceContext, review: StoredAiReview): StoredAiReview {
    workspace.aiReviews.save(review);
    emit(workspace.id, {
      type: 'ai_review',
      changeId: review.changeId,
      review: toAiReview(review),
    });
    return review;
  }

  function saveThread(
    workspace: WorkspaceContext,
    thread: StoredFollowUpThread,
  ): StoredFollowUpThread {
    workspace.followUps.save(thread);
    emit(workspace.id, { type: 'follow_up', changeId: thread.changeId, thread });
    return thread;
  }

  async function start(
    workspace: WorkspaceContext,
    changeId: string,
    machineId: string,
  ): Promise<Result<AiReview>> {
    settle(workspace);
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const project = findProjectForChange(workspace, change.value);
    if (!project) {
      return refused(
        'conflict',
        `Add ${change.value.listed.repository} as a project and set its checkout on ${machine.device} first.`,
      );
    }
    const checkoutFolder = project.checkouts[machineId];
    if (!checkoutFolder) {
      return refused(
        'conflict',
        `Set where ${project.repository} is checked out on ${machine.device} in Machines first.`,
      );
    }
    const current = latestAiReview(workspace, changeId);
    if (current?.state === 'running') {
      return refused('conflict', 'An AI review is already running for this change.');
    }

    // Ensure the change detail and diff at headCommit are loaded (e.g. when started from the list).
    let detail = workspace.details.find(changeId);
    let diff = detail && findDiff(workspace, changeId, detail.detail.headCommit);
    if (!detail || !diff) {
      const opened = await openChange(workspace, { openForge, clock }, changeId, { saved: false });
      if (!opened.ok) return opened;
      detail = workspace.details.find(changeId);
      diff = detail && findDiff(workspace, changeId, detail.detail.headCommit);
    }
    if (!detail || !diff) {
      return refused('unavailable', 'Could not read the diff of this change yet. Try again.');
    }

    const commit = detail.detail.headCommit;
    const startedAt = clock.now().toISOString();
    const firstStep = `Syncing rules and skills to ${machine.device}`;
    const stored: StoredAiReview = {
      id: newId(),
      changeId,
      commit,
      machineId: machine.id,
      machineName: machine.device,
      state: 'running',
      steps: [{ at: startedAt, text: firstStep }],
      progress: firstStep,
      summary: null,
      verdict: null,
      ticketCoverage: null,
      findingsAdded: 0,
      findingsSuppressed: 0,
      problem: null,
      startedAt,
      finishedAt: null,
      sessionId: null,
      checkoutFolder,
    };
    const subject = subjectOf(workspace, changeId, machine.device);
    workspace.atomically(() => {
      workspace.aiReviews.save(stored);
      workspace.audit.record('ai_review_started', subject);
    });
    const publicReview = toAiReview(stored);
    emit(workspace.id, { type: 'ai_review', changeId, review: publicReview });

    const run = runReview(workspace, stored, project, detail, diff, subject)
      .catch((error) => {
        if (stopped) return;
        onError?.(error);
        try {
          const latest = workspace.aiReviews.find(stored.id);
          if (latest?.state === 'running') {
            const failed: StoredAiReview = {
              ...latest,
              state: 'failed',
              progress: null,
              problem: 'The AI review stopped because of an unexpected error.',
              finishedAt: clock.now().toISOString(),
            };
            workspace.atomically(() => {
              workspace.aiReviews.save(failed);
              workspace.audit.record('ai_review_failed', subject);
            });
            emit(workspace.id, { type: 'ai_review', changeId, review: toAiReview(failed) });
          }
        } catch {
          // Storage was closed while shutting down; the next startup marks the job interrupted.
        }
      })
      .finally(() => {
        runningReviews.delete(stored.id);
        cancelledReviews.delete(stored.id);
      });
    runningReviews.set(stored.id, run);
    return done(publicReview);
  }

  async function runReview(
    workspace: WorkspaceContext,
    initial: StoredAiReview,
    project: Project,
    detail: NonNullable<ReturnType<WorkspaceContext['details']['find']>>,
    diff: StoredDiff,
    subject: string,
  ): Promise<void> {
    let review = initial;
    const machine = workspace.machines.find(review.machineId);
    if (!machine) {
      failReview(workspace, review, 'The chosen machine is no longer in this workspace.', subject);
      return;
    }

    const synced = await syncLibrary(workspace, library, machine.id);
    if (stopped || cancelledReviews.has(review.id)) return;
    if (!synced.ok) {
      failReview(workspace, review, synced.problem.message, subject);
      return;
    }

    const ticketKey = findTicketKey(project.jiraKeys, {
      title: detail.detail.title,
      sourceBranch: detail.detail.sourceBranch,
      description: detail.detail.description,
    });
    let ticket = null;
    if (ticketKey && ticketReader) {
      review = saveReview(workspace, appendStep(review, `Reading linked ticket ${ticketKey}`));
      try {
        ticket = await ticketReader.read(workspace, ticketKey);
      } catch (error) {
        onError?.(error);
        ticket = null;
      }
      if (stopped || cancelledReviews.has(review.id)) return;
    }

    const place = placeOnMachine(workspace, machine);
    const rulesText = composeReviewRules(workspace, library.shared);
    const existingComments: ReviewCommentContext[] = detail.threads.flatMap((thread) =>
      thread.comments.map((comment) => ({
        id: comment.id,
        author: comment.author,
        place: thread.place,
        body: comment.body,
        url: comment.url,
      })),
    );

    const result = await engine.review({
      reviewId: review.id,
      workspaceId: workspace.id,
      machine,
      checkoutFolder: review.checkoutFolder,
      claudeFolder: place.claudeFolder,
      libraryFolder: `${place.folder}/library`,
      rulesText,
      headCommit: review.commit,
      baseBranch: project.baseBranch,
      change: {
        title: detail.detail.title,
        description: detail.detail.description,
        sourceBranch: detail.detail.sourceBranch,
        targetBranch: detail.detail.targetBranch,
      },
      diff: formatUnifiedDiff(diff.files),
      existingComments,
      ticket,
      onProgress(step) {
        if (stopped || cancelledReviews.has(review.id)) return;
        const text = step.trim();
        if (text === '' || text === review.progress) return;
        review = saveReview(workspace, appendStep(review, text));
      },
    });

    if (stopped || cancelledReviews.has(review.id)) return;
    if (!result.ok) {
      if (result.problem.kind === 'cancelled') {
        const cancelled: StoredAiReview = {
          ...review,
          state: 'cancelled',
          progress: null,
          finishedAt: clock.now().toISOString(),
        };
        workspace.atomically(() => {
          workspace.aiReviews.save(cancelled);
          workspace.audit.record('ai_review_cancelled', subject);
        });
        emit(workspace.id, {
          type: 'ai_review',
          changeId: review.changeId,
          review: toAiReview(cancelled),
        });
        return;
      }
      const message =
        result.problem.kind === 'machine'
          ? machineProblemText(result.problem.problem, machine)
          : result.problem.message;
      failReview(workspace, review, message, subject);
      return;
    }

    const saved = addFindings(
      workspace,
      clock,
      review.changeId,
      review.commit,
      result.value.findings,
    );
    if (!saved.ok) {
      failReview(workspace, review, saved.problem.message, subject);
      return;
    }

    const finished: StoredAiReview = {
      ...review,
      state: 'finished',
      progress: null,
      sessionId: result.value.sessionId,
      summary: result.value.summary,
      verdict: result.value.verdict,
      ticketCoverage: result.value.ticketCoverage,
      findingsAdded: saved.value.added.length,
      findingsSuppressed: saved.value.leftOut.length,
      problem: null,
      finishedAt: clock.now().toISOString(),
    };
    workspace.atomically(() => {
      workspace.aiReviews.save(finished);
      workspace.audit.record('ai_review_finished', subject);
    });
    emit(workspace.id, {
      type: 'ai_review',
      changeId: review.changeId,
      review: toAiReview(finished),
      remarks: workspace.remarks.listFor(review.changeId).map(toRemark),
    });
  }

  function failReview(
    workspace: WorkspaceContext,
    review: StoredAiReview,
    problem: string,
    subject: string,
  ): void {
    const failed: StoredAiReview = {
      ...review,
      state: 'failed',
      progress: null,
      problem,
      finishedAt: clock.now().toISOString(),
    };
    workspace.atomically(() => {
      workspace.aiReviews.save(failed);
      workspace.audit.record('ai_review_failed', subject);
    });
    emit(workspace.id, {
      type: 'ai_review',
      changeId: review.changeId,
      review: toAiReview(failed),
    });
  }

  async function cancel(
    workspace: WorkspaceContext,
    changeId: string,
    reviewId: string,
  ): Promise<Result<AiReview>> {
    settle(workspace);
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const review = workspace.aiReviews.find(reviewId);
    if (review?.changeId !== changeId) {
      return refused('not_found', 'This AI review does not exist on this change.');
    }
    if (review.state !== 'running') return done(toAiReview(review));
    cancelledReviews.add(reviewId);
    const cancelled: StoredAiReview = {
      ...review,
      state: 'cancelled',
      progress: null,
      finishedAt: clock.now().toISOString(),
    };
    const subject = subjectOf(workspace, changeId, review.machineName);
    workspace.atomically(() => {
      workspace.aiReviews.save(cancelled);
      workspace.audit.record('ai_review_cancelled', subject);
    });
    emit(workspace.id, { type: 'ai_review', changeId, review: toAiReview(cancelled) });
    await engine.cancel(reviewId);
    return done(toAiReview(cancelled));
  }

  async function startBatch(
    workspace: WorkspaceContext,
    changeIds: string[],
    machineId: string,
  ): Promise<Result<{ started: AiReview[]; skipped: { changeId: string; reason: string }[] }>> {
    settle(workspace);
    if (!workspace.machines.find(machineId)) return noSuchMachine();
    const unique = [...new Set(changeIds)];
    for (const id of unique) {
      if (!workspace.changes.find(id)) {
        return refused('not_found', 'Some of these changes do not exist in this workspace.');
      }
    }
    const started: AiReview[] = [];
    const skipped: { changeId: string; reason: string }[] = [];
    for (const id of unique) {
      const result = await start(workspace, id, machineId);
      if (result.ok) started.push(result.value);
      else skipped.push({ changeId: id, reason: result.problem.message });
    }
    return done({ started, skipped });
  }

  async function askFollowUp(
    workspace: WorkspaceContext,
    changeId: string,
    input: FollowUpInput,
  ): Promise<Result<FollowUpThread>> {
    settle(workspace);
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const review = workspace.aiReviews.find(input.reviewId);
    if (review?.changeId !== changeId) {
      return refused('not_found', 'This AI review does not exist on this change.');
    }
    if (review.state !== 'finished' || !review.sessionId) {
      return refused(
        'conflict',
        'Follow-up questions need a finished AI review. Start an AI review first.',
      );
    }
    const machine = workspace.machines.find(review.machineId);
    if (!machine) {
      return refused(
        'conflict',
        `${review.machineName} is no longer in this workspace. Run a new AI review on another machine.`,
      );
    }

    let thread: StoredFollowUpThread | undefined;
    let findingContext: FollowUpRequest['context']['finding'] = null;
    if (input.threadId) {
      const found = workspace.followUps.find(input.threadId);
      if (found?.changeId !== changeId) {
        return refused('not_found', 'This follow-up thread does not exist on this change.');
      }
      thread = found;
      if (thread.remarkId) {
        const remark = workspace.remarks.find(thread.remarkId);
        if (remark) findingContext = toFindingContext(remark);
      }
    } else if (input.remarkId) {
      const remark = workspace.remarks.find(input.remarkId);
      if (remark?.changeId !== changeId) {
        return refused('not_found', 'This finding does not exist on this change.');
      }
      findingContext = toFindingContext(remark);
      thread = workspace.followUps
        .listFor(changeId)
        .find((existing) => existing.reviewId === review.id && existing.remarkId === remark.id);
      if (!thread) {
        const now = clock.now().toISOString();
        thread = {
          id: newId(),
          changeId,
          reviewId: review.id,
          remarkId: remark.id,
          place: remark.place,
          state: 'idle',
          streaming: null,
          problem: null,
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
      }
    } else if (input.place) {
      const targetPlace = input.place;
      thread = workspace.followUps
        .listFor(changeId)
        .find(
          (existing) =>
            existing.reviewId === review.id &&
            existing.remarkId === null &&
            samePlace(existing.place, targetPlace),
        );
      if (!thread) {
        const now = clock.now().toISOString();
        thread = {
          id: newId(),
          changeId,
          reviewId: review.id,
          remarkId: null,
          place: targetPlace,
          state: 'idle',
          streaming: null,
          problem: null,
          messages: [],
          createdAt: now,
          updatedAt: now,
        };
      }
    } else {
      return refused('invalid', 'Choose a finding or lines to ask about.');
    }

    if (thread.state === 'answering') {
      return refused('conflict', 'Wait for the current answer to finish, or stop it first.');
    }

    const question = input.question.trim();
    const now = clock.now().toISOString();
    const previousMessages = thread.messages.map(({ role, text }) => ({ role, text }));
    const updated: StoredFollowUpThread = {
      ...thread,
      state: 'answering',
      streaming: '',
      problem: null,
      messages: [...thread.messages, { id: newId(), role: 'user', text: question, at: now }],
      updatedAt: now,
    };
    saveThread(workspace, updated);

    const turnId = newId();
    const diff = findDiff(workspace, changeId, review.commit);
    const codeExcerpt = diff ? excerptFor(diff.files, updated.place) : null;
    const place = placeOnMachine(workspace, machine);
    const rulesText = composeReviewRules(workspace, library.shared);
    const sessionId = review.sessionId;

    const promise = (async () => {
      let current = updated;
      let streamed = '';
      const result = await engine.followUp({
        turnId,
        reviewId: review.id,
        workspaceId: workspace.id,
        machine,
        checkoutFolder: review.checkoutFolder,
        claudeFolder: place.claudeFolder,
        libraryFolder: `${place.folder}/library`,
        rulesText,
        headCommit: review.commit,
        sessionId,
        context: {
          place: current.place,
          finding: findingContext,
          codeExcerpt,
          previousMessages,
        },
        question,
        onChunk(chunk) {
          if (stopped || cancelledTurns.has(turnId) || chunk === '') return;
          streamed += chunk;
          current = saveThread(workspace, {
            ...current,
            streaming: streamed,
            updatedAt: clock.now().toISOString(),
          });
        },
      });

      if (stopped || cancelledTurns.has(turnId)) return;
      const doneAt = clock.now().toISOString();
      if (!result.ok) {
        if (result.problem.kind === 'cancelled') {
          saveThread(workspace, {
            ...current,
            state: 'idle',
            streaming: null,
            problem: null,
            updatedAt: doneAt,
          });
          return;
        }
        const message =
          result.problem.kind === 'machine'
            ? machineProblemText(result.problem.problem, machine)
            : result.problem.message;
        saveThread(workspace, {
          ...current,
          state: 'failed',
          streaming: null,
          problem: message,
          updatedAt: doneAt,
        });
        return;
      }

      const answer = result.value.text.trim() || streamed.trim();
      saveThread(workspace, {
        ...current,
        state: 'idle',
        streaming: null,
        problem: null,
        messages: [
          ...current.messages,
          { id: newId(), role: 'assistant', text: answer, at: doneAt },
        ],
        updatedAt: doneAt,
      });
    })()
      .catch((error) => {
        if (stopped) return;
        onError?.(error);
        try {
          const latest = workspace.followUps.find(updated.id);
          if (latest?.state === 'answering') {
            saveThread(workspace, {
              ...latest,
              state: 'failed',
              streaming: null,
              problem: 'Could not get a follow-up answer because of an unexpected error.',
              updatedAt: clock.now().toISOString(),
            });
          }
        } catch {
          // Storage was closed while shutting down.
        }
      })
      .finally(() => {
        if (runningFollowUps.get(updated.id)?.turnId === turnId) {
          runningFollowUps.delete(updated.id);
        }
        cancelledTurns.delete(turnId);
      });

    runningFollowUps.set(updated.id, { turnId, promise });
    return done(updated);
  }

  async function cancelFollowUp(
    workspace: WorkspaceContext,
    changeId: string,
    threadId: string,
  ): Promise<Result<FollowUpThread>> {
    settle(workspace);
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const thread = workspace.followUps.find(threadId);
    if (thread?.changeId !== changeId) {
      return refused('not_found', 'This follow-up thread does not exist on this change.');
    }
    const active = runningFollowUps.get(threadId);
    if (!active || thread.state !== 'answering') return done(thread);
    cancelledTurns.add(active.turnId);
    const updated = saveThread(workspace, {
      ...thread,
      state: 'idle',
      streaming: null,
      problem: null,
      updatedAt: clock.now().toISOString(),
    });
    await engine.cancel(active.turnId);
    return done(updated);
  }

  /** Waits for in-flight reviews and follow-ups (used in tests and graceful shutdown). */
  async function whenIdle(): Promise<void> {
    while (runningReviews.size > 0 || runningFollowUps.size > 0) {
      await Promise.all([
        ...runningReviews.values(),
        ...[...runningFollowUps.values()].map(({ promise }) => promise),
      ]);
    }
  }

  /** Stops accepting further updates when the hub shuts down. */
  function stop(): void {
    stopped = true;
  }

  return {
    settle,
    start,
    cancel,
    startBatch,
    askFollowUp,
    cancelFollowUp,
    whenIdle,
    stop,
  };
}

export type AiReviewRunner = ReturnType<typeof createAiReviewRunner>;

function toFindingContext(
  remark: Pick<Remark, 'severity' | 'text' | 'explanation' | 'evidence' | 'suggestion'>,
): NonNullable<FollowUpRequest['context']['finding']> {
  return {
    severity: remark.severity,
    text: remark.text,
    explanation: remark.explanation,
    evidence: remark.evidence,
    suggestion: remark.suggestion,
  };
}

function formatUnifiedDiff(files: readonly ForgeFile[]): string {
  return files
    .map((file) => {
      const header = `diff --git a/${file.oldPath} b/${file.path}\n--- a/${file.oldPath}\n+++ b/${file.path}`;
      if (file.omitted === 'binary') return `${header}\nBinary files differ`;
      if (file.omitted === 'too_large')
        return `${header}\n(Patch omitted because file is too large)`;
      if (!file.patch) return header;
      return `${header}\n${file.patch}`;
    })
    .join('\n\n');
}

function excerptFor(files: readonly ForgeFile[], place: Place): string | null {
  if (place.kind === 'change') return null;
  const file = files.find((candidate) => candidate.path === place.path);
  if (!file?.patch) return null;
  if (place.kind === 'file') return file.patch.slice(0, 4_000);
  const hunks = parseHunks(file.patch);
  const lines: string[] = [];
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      const number = place.side === 'old' ? line.old : line.new;
      if (number !== undefined && number >= place.start && number <= place.end) {
        const prefix = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
        lines.push(`${number}: ${prefix}${line.text}`);
      }
    }
  }
  return lines.length > 0 ? lines.join('\n') : file.patch.slice(0, 2_000);
}

function samePlace(a: Place, b: Place): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'change') return true;
  if (a.kind === 'file' && b.kind === 'file') return a.path === b.path;
  return (
    a.kind === 'lines' &&
    b.kind === 'lines' &&
    a.path === b.path &&
    a.side === b.side &&
    a.start === b.start &&
    a.end === b.end
  );
}
