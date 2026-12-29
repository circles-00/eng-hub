import type {
  AiReview,
  FollowUpThread,
  LiveEvent,
  Place,
  Project,
  Remark,
  StartAiReview,
} from '@eng/contracts';
import { parseHunks } from '@eng/diff';
import { defaultRule } from '../library/default-rules';
import { bringLibrary, type LibraryServices, reviewLibrary, sendLibrary } from '../library/sync';
import { placeOnMachine } from '../machines/machines';
import { machineProblemText, noSuchMachine } from '../machines/problems';
import { newId } from '../new-id';
import type { ForgeFile, OpenForge } from '../ports/forge';
import type {
  StoredAiReview,
  StoredDiff,
  StoredFollowUpThread,
  StoredMachine,
} from '../ports/records';
import type {
  FollowUpRequest,
  ReviewCommentContext,
  ReviewEngine,
  ReviewRun,
  TicketDetail,
  TicketReader,
} from '../ports/review-engine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange, findProjectForChange, latestAiReview, toAiReview } from './change-state';
import { openChange } from './open-change';
import { addFindings, toRemark } from './remarks';
import { whyNotHere } from './review-tools';
import { findTicketKey } from './ticket-key';
import { findDiff } from './versions';

const maxSteps = 40;
/** More than this at once would slow the machine down and use up the user's allowance in a burst. */
const atOncePerMachine = 2;
/** How often an answer that is streaming in is saved and sent on. */
const streamEveryMs = 100;
/** In characters. There has to be room left to read files. */
const largestDiff = 400_000;

export interface AiReviewServices {
  engine: ReviewEngine;
  library: LibraryServices;
  openForge: OpenForge;
  ticketReader?: TicketReader | undefined;
  publish?: ((workspaceId: string, event: LiveEvent) => void) | undefined;
  onError: (error: unknown) => void;
}

export interface FollowUpInput {
  reviewId: string;
  threadId?: string | undefined;
  remarkId?: string | null | undefined;
  place?: Place | undefined;
  question: string;
}

/** Runs AI reviews and follow-ups. What has happened so far is always in the workspace's database. */
export function createAiReviewRunner(services: AiReviewServices) {
  const { engine, library, openForge, ticketReader, publish, onError } = services;
  const { clock } = library;
  const runningReviews = new Map<string, Promise<void>>();
  const cancelledReviews = new Set<string>();
  const runningFollowUps = new Map<string, { turnId: string; promise: Promise<void> }>();
  const cancelledTurns = new Set<string>();
  const queues = new Map<string, { busy: number; waiting: (() => void)[] }>();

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

  /** For when the hub starts. What an earlier one was doing has ended with it. */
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
      cleanUp(workspace, review);
    }
    for (const thread of workspace.followUps.list()) {
      if (thread.state !== 'answering' || runningFollowUps.has(thread.id)) continue;
      cleanUp(workspace, workspace.aiReviews.find(thread.reviewId));
      workspace.followUps.save({
        ...thread,
        state: 'failed',
        streaming: null,
        problem: 'The hub restarted before the answer finished. Send your question again.',
        updatedAt: now,
      });
    }
  }

  function cleanUp(workspace: WorkspaceContext, review: StoredAiReview | undefined): void {
    const machine = review && workspace.machines.find(review.machineId);
    if (machine)
      engine
        .cleanUp(runOf(workspace, review, machine, projectIdOf(workspace, review)))
        .catch(onError);
  }

  function runOf(
    workspace: WorkspaceContext,
    review: StoredAiReview,
    machine: StoredMachine,
    projectId: string | null,
  ): ReviewRun {
    const { folder, claudeFolder } = placeOnMachine(workspace, machine);
    const { tool, model, effort } = review;
    return {
      ...{ tool, model, effort },
      reviewId: review.id,
      workspaceId: workspace.id,
      machine,
      checkoutFolder: review.checkoutFolder,
      claudeFolder,
      library: reviewLibrary(workspace, library.shared, projectId, folder),
      headCommit: review.commit,
    };
  }

  /** Null when the project was removed since. */
  function projectIdOf(workspace: WorkspaceContext, { changeId }: StoredAiReview): string | null {
    const change = workspace.changes.find(changeId);
    return (change && findProjectForChange(workspace, change)?.id) ?? null;
  }

  /** Waits until few enough reviews run on this machine, for whichever workspace. */
  async function inTurn(device: string, onWait: () => void, work: () => Promise<void>) {
    const queue = queues.get(device) ?? { busy: 0, waiting: [] };
    queues.set(device, queue);
    if (queue.busy < atOncePerMachine) queue.busy += 1;
    else {
      onWait();
      await new Promise<void>((resolve) => queue.waiting.push(resolve));
    }
    try {
      await work();
    } finally {
      const next = queue.waiting.shift();
      if (next) next();
      else queue.busy -= 1;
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
    { machineId, tool, model, effort }: StartAiReview,
  ): Promise<Result<AiReview>> {
    const isRunning = () => latestAiReview(workspace, changeId)?.state === 'running';
    const alreadyRunning = () =>
      refused('conflict', 'An AI review is already running for this change.');
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const unusable = whyNotHere(machine, { tool });
    if (unusable) return refused('conflict', unusable);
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
    if (isRunning()) return alreadyRunning();

    // What the hub has may be days old when the review is started from the list.
    const opened = await openChange(workspace, { openForge, clock }, changeId, { saved: false });
    if (!opened.ok) return opened;
    const detail = workspace.details.find(changeId);
    const diff = detail && findDiff(workspace, changeId, detail.detail.headCommit);
    if (!detail || !diff) {
      return refused('unavailable', 'Could not read the diff of this change yet. Try again.');
    }

    // It may have been started twice while the forge was answering.
    if (isRunning()) return alreadyRunning();

    const commit = detail.detail.headCommit;
    const startedAt = clock.now().toISOString();
    const firstStep = `Sending rules and skills to ${machine.device}`;
    const stored: StoredAiReview = {
      id: newId(),
      changeId,
      commit,
      ...{ tool, model, effort },
      machineId: machine.id,
      machineName: machine.device,
      state: 'running',
      steps: [{ at: startedAt, text: firstStep }],
      progress: firstStep,
      summary: null,
      verdict: null,
      ticketCoverage: null,
      unreadTicket: null,
      findingsAdded: 0,
      findingsSuppressed: 0,
      findingsKnown: 0,
      notGiven: [],
      unreadable: 0,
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

    const onWait = () => {
      saveReview(
        workspace,
        appendStep(stored, `Waiting for other AI reviews on ${machine.device}`),
      );
    };
    const run = inTurn(machine.device, onWait, () =>
      runReview(workspace, stored.id, project, detail, diff, subject),
    )
      .catch((error) => {
        onError(error);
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
    id: string,
    project: Project,
    detail: NonNullable<ReturnType<WorkspaceContext['details']['find']>>,
    diff: StoredDiff,
    subject: string,
  ): Promise<void> {
    let review = workspace.aiReviews.find(id);
    if (review?.state !== 'running') return;
    const machine = workspace.machines.find(review.machineId);
    if (!machine) {
      failReview(workspace, review, 'The chosen machine is no longer in this workspace.', subject);
      return;
    }

    // The same until the end, also when the project is removed in the meantime.
    const projectId = projectIdOf(workspace, review);
    const synced = await sendLibrary(workspace, library, machine.id, projectId);
    if (cancelledReviews.has(id)) return;
    if (!synced.ok) {
      failReview(workspace, review, synced.problem.message, subject);
      return;
    }

    const ticketKey = findTicketKey(project.jiraKeys, {
      title: detail.detail.title,
      sourceBranch: detail.detail.sourceBranch,
      description: detail.detail.description,
    });
    let ticket: TicketDetail | null = null;
    if (ticketKey) {
      if (ticketReader) {
        review = saveReview(workspace, appendStep(review, `Reading ticket ${ticketKey}`));
        ticket = await ticketReader.read(workspace, ticketKey).catch((error) => {
          onError(error);
          return null;
        });
        if (cancelledReviews.has(id)) return;
      }
      if (!ticket) review = saveReview(workspace, { ...review, unreadTicket: ticketKey });
    }

    const existingComments: ReviewCommentContext[] = detail.threads.flatMap((thread) =>
      thread.comments.map((comment) => ({
        id: comment.id,
        author: comment.author,
        place: thread.place,
        body: comment.body,
        url: comment.url,
      })),
    );

    const running = review;
    let latest = running;
    const earlier = workspace.remarks
      .listFor(running.changeId)
      .filter(({ author }) => author === 'ai');
    const result = await engine.review({
      ...runOf(workspace, running, machine, projectId),
      reviewRules: defaultRule(workspace, library.shared, projectId, 'review'),
      baseBranch: project.baseBranch,
      change: {
        title: detail.detail.title,
        description: detail.detail.description,
        sourceBranch: detail.detail.sourceBranch,
        targetBranch: detail.detail.targetBranch,
      },
      diff: formatUnifiedDiff(diff.files),
      existingComments,
      earlierFindings: earlier
        // On code that changed since, it may be found again.
        .filter(({ decision, outdated }) => decision !== 'fixed' && !outdated)
        .map(({ place, text }) => ({ place, text })),
      acceptedFixes: earlier
        .filter(({ decision }) => decision === 'fixed')
        // As the review said it, so that it can say the same again.
        .map(({ place, text, originalText }) => ({ place, text: originalText ?? text })),
      ticket,
      onProgress(step) {
        if (cancelledReviews.has(id) || step === latest.progress) return;
        latest = saveReview(workspace, appendStep(latest, step));
      },
    });
    review = latest;

    if (cancelledReviews.has(id)) return;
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

    // New commits may have arrived meanwhile, and only the diff of the newest is kept.
    if (!findDiff(workspace, review.changeId, review.commit)) workspace.diffs.save(diff);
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
      model: result.value.model ?? review.model,
      notGiven: result.value.notGiven,
      summary: result.value.summary,
      verdict: result.value.verdict,
      ticketCoverage: result.value.ticketCoverage,
      findingsAdded: saved.value.added.length,
      findingsSuppressed: saved.value.dismissed,
      findingsKnown: saved.value.known,
      unreadable: result.value.unreadable,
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
    options: StartAiReview,
  ): Promise<Result<{ started: AiReview[]; skipped: { changeId: string; reason: string }[] }>> {
    if (!workspace.machines.find(options.machineId)) return noSuchMachine();
    const unique = [...new Set(changeIds)];
    for (const id of unique) {
      if (!workspace.changes.find(id)) {
        return refused('not_found', 'Some of these changes do not exist in this workspace.');
      }
    }
    const started: AiReview[] = [];
    const skipped: { changeId: string; reason: string }[] = [];
    for (const id of unique) {
      const result = await start(workspace, id, options);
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
        if (remark) {
          findingContext = toFindingContext(remark);
          thread = { ...thread, place: remark.place };
        }
      }
    } else if (input.remarkId) {
      const remark = workspace.remarks.find(input.remarkId);
      if (remark?.changeId !== changeId) {
        return refused('not_found', 'This finding does not exist on this change.');
      }
      findingContext = toFindingContext(remark);
      thread = workspace.followUps
        .listFor(changeId)
        .findLast((existing) => existing.remarkId === remark.id);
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
    const last = thread.messages.at(-1);
    const isRetry = thread.state === 'failed' && last?.role === 'user' && last.text === question;
    const before = isRetry ? thread.messages.slice(0, -1) : thread.messages;
    const previousMessages = before.map(({ role, text }) => ({ role, text }));
    const updated: StoredFollowUpThread = {
      ...thread,
      // The newest review is the one that answers.
      reviewId: review.id,
      state: 'answering',
      streaming: '',
      problem: null,
      messages: [...before, { id: newId(), role: 'user', text: question, at: now }],
      updatedAt: now,
    };
    const subject = subjectOf(workspace, changeId, machine.device);
    workspace.atomically(() => {
      workspace.followUps.save(updated);
      workspace.audit.record('follow_up_asked', subject);
    });
    emit(workspace.id, { type: 'follow_up', changeId, thread: updated });

    const turnId = newId();
    const diff = findDiff(workspace, changeId, review.commit);
    const codeExcerpt = diff ? excerptFor(diff.files, updated.place) : null;
    const sessionId = review.sessionId;

    const promise = (async () => {
      let current = updated;
      let streamed = '';
      let timer: ReturnType<typeof setTimeout> | undefined;
      const sendOn = () => {
        timer = undefined;
        if (cancelledTurns.has(turnId)) return;
        const updatedAt = clock.now().toISOString();
        current = saveThread(workspace, { ...current, streaming: streamed, updatedAt });
      };
      // Rules may have changed since the review.
      const projectId = projectIdOf(workspace, review);
      const brought = await bringLibrary(workspace, library, machine.id, projectId);
      if (cancelledTurns.has(turnId)) return;
      if (!brought.ok) {
        saveThread(workspace, {
          ...current,
          state: 'failed',
          streaming: null,
          problem: brought.problem.message,
          updatedAt: clock.now().toISOString(),
        });
        return;
      }
      const result = await engine
        .followUp({
          ...runOf(workspace, review, machine, projectId),
          turnId,
          sessionId,
          context: {
            place: current.place,
            finding: findingContext,
            codeExcerpt,
            previousMessages,
          },
          question,
          onChunk(chunk) {
            streamed += chunk;
            timer ??= setTimeout(sendOn, streamEveryMs);
          },
        })
        .finally(() => clearTimeout(timer));

      if (cancelledTurns.has(turnId)) return;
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
        // Asking again would fail the same way until there is a new review.
        const asked = workspace.aiReviews.find(review.id);
        if (asked && result.problem.kind === 'session_unavailable') {
          saveReview(workspace, { ...asked, sessionId: null });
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

      const answer = result.value.text;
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
        onError(error);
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
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const thread = workspace.followUps.find(threadId);
    if (thread?.changeId !== changeId) {
      return refused('not_found', 'This follow-up thread does not exist on this change.');
    }
    const active = runningFollowUps.get(threadId);
    if (!active || thread.state !== 'answering') return done(thread);
    cancelledTurns.add(active.turnId);
    const updated: StoredFollowUpThread = {
      ...thread,
      state: 'idle',
      streaming: null,
      problem: null,
      updatedAt: clock.now().toISOString(),
    };
    const machineName = workspace.aiReviews.find(thread.reviewId)?.machineName ?? 'a machine';
    workspace.atomically(() => {
      workspace.followUps.save(updated);
      workspace.audit.record('follow_up_stopped', subjectOf(workspace, changeId, machineName));
    });
    emit(workspace.id, { type: 'follow_up', changeId, thread: updated });
    await engine.cancel(active.turnId);
    return done(updated);
  }

  /** Waits for in-flight reviews and follow-ups. */
  async function whenIdle(): Promise<void> {
    while (runningReviews.size > 0 || runningFollowUps.size > 0) {
      await Promise.all([
        ...runningReviews.values(),
        ...[...runningFollowUps.values()].map(({ promise }) => promise),
      ]);
    }
  }

  return {
    settle,
    start,
    cancel,
    startBatch,
    askFollowUp,
    cancelFollowUp,
    whenIdle,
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

/** Files that no longer fit are named, so that they are read in the checkout. */
function formatUnifiedDiff(files: readonly ForgeFile[]): string {
  let left = largestDiff;
  return files
    .map(({ oldPath, path, omitted, patch }) => {
      const header = `diff --git a/${oldPath} b/${path}\n--- a/${oldPath}\n+++ b/${path}`;
      if (omitted === 'binary') return `${header}\nBinary files differ`;
      if (!patch && !omitted) return header;
      if (!patch || patch.length > left) {
        return `${header}\n(Too large to show here. Read the file itself.)`;
      }
      left -= patch.length;
      return `${header}\n${patch}`;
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
