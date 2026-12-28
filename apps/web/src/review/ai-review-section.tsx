import {
  type AiReview,
  listMachinesRoute,
  listProjectsRoute,
  type RequirementStatus,
  reviewToolNames,
  type TicketCoverage,
  type Verdict,
} from '@eng/contracts';
import { Badge, Button, ButtonLink, ConfirmDialog, Notice, StatusMark } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play, RotateCcw, Square } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { hubQuery } from '../hub/queries';
import { formatAgo, formatClock } from '../shared/format-time';
import { useWorkspace } from '../shell/workspace';
import styles from './ai-review-section.module.css';
import { Markdown } from './markdown';
import { useReview } from './review-context';
import { formatEffort } from './review-tools';
import { StartAiReviewDialog } from './start-ai-review-dialog';

const verdictLabels: Record<Verdict, ReactNode> = {
  approve: <StatusMark kind="success">Approve</StatusMark>,
  request_changes: <StatusMark kind="failure">Ask for changes</StatusMark>,
  comment: <StatusMark kind="note">Comment</StatusMark>,
};

const requirementMarks: Record<RequirementStatus, ReactNode> = {
  met: <StatusMark kind="success">Met</StatusMark>,
  partly_met: <StatusMark kind="attention">Partly met</StatusMark>,
  missing: <StatusMark kind="failure">Missing</StatusMark>,
  not_verifiable: <StatusMark kind="off">Not verifiable</StatusMark>,
};

/** Controls and results of an AI review inside the change overview. */
export function AiReviewSection() {
  const { id: workspaceId } = useWorkspace();
  const { open, canEdit, ai } = useReview();
  const params = { workspaceId };
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));

  const project = open.projectId
    ? projects.data?.projects.find((item) => item.id === open.projectId)
    : undefined;
  const availableMachines = (machines.data?.machines ?? []).filter(
    (machine) => project !== undefined && machine.id in project.checkouts,
  );

  const review = open.aiReview;
  const isRunning = review?.state === 'running';
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState<AiReview>();

  return (
    <section className={styles.section} aria-label="AI review">
      <div className={styles.header}>
        <span className={styles.heading}>AI review</span>
        {review && <ReviewState review={review} />}
        {canEdit && (
          <div className={styles.controls}>
            {isRunning ? (
              <Button
                variant="danger"
                icon={Square}
                onClick={() => {
                  ai.cancel.reset();
                  setStopping(review);
                }}
              >
                Stop review
              </Button>
            ) : availableMachines.length > 0 ? (
              <Button
                icon={review ? RotateCcw : Play}
                onClick={() => {
                  ai.start.reset();
                  setStarting(true);
                }}
              >
                {review ? 'Run AI review again' : 'Start AI review'}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {starting && (
        <StartAiReviewDialog
          workspaceId={workspaceId}
          title={review ? 'Run AI review again' : 'Start AI review'}
          machines={availableMachines}
          initialMachineId={review?.machineId}
          pending={ai.start.isPending}
          error={ai.start.error?.message}
          onClose={() => setStarting(false)}
          onStart={(choice) => ai.start.mutate(choice, { onSuccess: () => setStarting(false) })}
        />
      )}

      {stopping && (
        <ConfirmDialog
          title="Stop this AI review?"
          open
          onOpenChange={(isOpen) => !isOpen && setStopping(undefined)}
          confirm={{ label: 'Stop review', icon: Square, danger: true }}
          pending={ai.cancel.isPending}
          problem={ai.cancel.error?.message}
          changed={
            ai.cancel.isIdle && !(isRunning && review.id === stopping.id)
              ? 'This review has ended meanwhile'
              : undefined
          }
          onConfirm={() =>
            ai.cancel.mutate(stopping.id, { onSuccess: () => setStopping(undefined) })
          }
        >
          <p>
            {reviewToolNames[stopping.tool]} stops reviewing <code>{open.change.repository}</code> #
            {open.change.number} on <code>{stopping.machineName}</code>. What it found so far is not
            kept. You can start a new review afterwards.
          </p>
        </ConfirmDialog>
      )}

      {!isRunning &&
        canEdit &&
        projects.isSuccess &&
        machines.isSuccess &&
        availableMachines.length === 0 && (
          <p className={styles.setup}>
            {!open.projectId ? (
              <>
                Add <code>{open.change.repository}</code> as a project and link a checkout on a
                machine to run an AI review.{' '}
                <ButtonLink
                  variant="quiet"
                  link={<Link to="/w/$workspaceId/projects" params={params} />}
                >
                  Open Projects
                </ButtonLink>
              </>
            ) : (
              <>
                No machine has a checkout of <code>{open.change.repository}</code> yet.{' '}
                <ButtonLink
                  variant="quiet"
                  link={<Link to="/w/$workspaceId/machines" params={params} />}
                >
                  Set up a checkout in Machines
                </ButtonLink>
              </>
            )}
          </p>
        )}

      {review && review.state !== 'finished' && (
        <div className={styles.meta}>
          <ReviewerMeta review={review} />
          <span>
            on <code>{review.machineName}</code>
          </span>
        </div>
      )}

      {review && isRunning && <RunningSteps review={review} />}

      {review && (review.state === 'failed' || review.state === 'interrupted') && (
        <Notice
          kind={review.state === 'interrupted' ? 'warning' : 'error'}
          title={review.state === 'interrupted' ? 'AI review interrupted' : 'AI review failed'}
        >
          {review.problem ?? 'The review did not finish.'}
        </Notice>
      )}

      {review && review.state === 'finished' && (
        <>
          <div className={styles.meta}>
            {review.verdict && verdictLabels[review.verdict]}
            <ReviewerMeta review={review} />
            <span>
              on <code>{review.machineName}</code>
              {review.finishedAt ? ` ${formatAgo(review.finishedAt)}` : ''}
            </span>
            <Badge>
              {`${review.findingsAdded} ${review.findingsKnown > 0 ? 'new ' : ''}${review.findingsAdded === 1 ? 'finding' : 'findings'}`}
            </Badge>
            {review.findingsSuppressed > 0 && (
              <span>
                {review.findingsSuppressed === 1
                  ? '1 left out, as you dismissed it before'
                  : `${review.findingsSuppressed} left out, as you dismissed them before`}
              </span>
            )}
            {review.findingsKnown > 0 && (
              <span>
                {review.findingsKnown === 1
                  ? '1 found again, and already listed'
                  : `${review.findingsKnown} found again, and already listed`}
              </span>
            )}
          </div>
          {review.commit !== open.headCommit && (
            <Notice kind="info" title="This review is about an earlier version of the code">
              Run it again to review the newest commits.
            </Notice>
          )}
          {review.notGiven.length > 0 && (
            <Notice
              kind="warning"
              title={
                review.notGiven.length === 1
                  ? `1 rule or skill file could not be given to ${reviewToolNames[review.tool]}`
                  : `${review.notGiven.length} rule or skill files could not be given to ${reviewToolNames[review.tool]}`
              }
            >
              <p>
                {reviewToolNames[review.tool]} can't open these files from your workspace's rules
                and skills:
              </p>
              <ul className={styles.notGivenList}>
                {review.notGiven.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {review.unreadable > 0 && (
            <Notice
              kind="warning"
              title={
                review.unreadable === 1
                  ? '1 part of the answer could not be read, and was left out'
                  : `${review.unreadable} parts of the answer could not be read, and were left out`
              }
            >
              Everything else is here. Run it again to see if something is missing.
            </Notice>
          )}
          {review.unreadTicket && (
            <Notice kind="warning" title={`${review.unreadTicket} could not be read`}>
              The review says nothing about what this ticket asks for.
            </Notice>
          )}
          {review.summary && <Markdown>{review.summary}</Markdown>}
          {review.ticketCoverage && <TicketCoverageView coverage={review.ticketCoverage} />}
        </>
      )}
    </section>
  );
}

function ReviewerMeta({ review }: { review: Pick<AiReview, 'tool' | 'model' | 'effort'> }) {
  return (
    <span className={styles.reviewer}>
      <span>{reviewToolNames[review.tool]}</span>
      {review.model && (
        <>
          {' · '}
          <code>{review.model}</code>
        </>
      )}
      {review.effort && ` · ${formatEffort(review.effort).toLowerCase()} effort`}
    </span>
  );
}

function ReviewState({ review }: { review: AiReview }) {
  switch (review.state) {
    case 'running':
      return <StatusMark kind="progress">Running</StatusMark>;
    case 'finished':
      return <StatusMark kind="success">Finished</StatusMark>;
    case 'cancelled':
      return <StatusMark kind="off">Stopped</StatusMark>;
    case 'interrupted':
      return <StatusMark kind="attention">Interrupted</StatusMark>;
    case 'failed':
      return <StatusMark kind="failure">Failed</StatusMark>;
  }
}

function RunningSteps({ review }: { review: AiReview }) {
  const recent = review.steps.slice(-5);
  if (recent.length === 0) return null;
  return (
    <ol className={styles.steps} aria-label="Review progress">
      {recent.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps append monotonically.
        <li key={index}>
          <span className={styles.stepTime}>{formatClock(step.at)}</span>
          <span>{step.text}</span>
        </li>
      ))}
    </ol>
  );
}

function TicketCoverageView({ coverage }: { coverage: TicketCoverage }) {
  return (
    <section className={styles.coverage} aria-label={`Ticket coverage for ${coverage.ticketKey}`}>
      <p className={styles.ticketHeader}>
        <span>Ticket coverage:</span>
        <code>{coverage.ticketKey}</code>
        <span>{coverage.ticketTitle}</span>
      </p>
      {coverage.requirements.length === 0 ? (
        <p className={styles.setup}>No specific requirements were listed on this ticket.</p>
      ) : (
        <ul className={styles.requirements}>
          {coverage.requirements.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: requirement order comes from the review output.
            <li key={index} className={styles.requirement}>
              <div className={styles.requirementRow}>
                {requirementMarks[item.status]}
                <div className={styles.requirementText}>
                  <Markdown>{item.requirement}</Markdown>
                </div>
              </div>
              {item.note.trim() !== '' && (
                <div className={styles.requirementNote}>
                  <Markdown>{item.note}</Markdown>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
