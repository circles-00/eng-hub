import { type Agent, type ConflictFix, readConflictFixRoute } from '@eng/contracts';
import { ButtonLink, Command, Disclosure, ListPlaceholder, Notice, StatusMark } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Bot, FileDiff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { useConflictAgent } from '../agents/fix-conflicts';
import { hubQuery } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import styles from './conflict-fix-section.module.css';
import { Markdown } from './markdown';
import { useReview } from './review-context';

/** Nobody tells the hub when the user commits or pushes by hand. */
const askEveryMs = 60_000;

/** What the last agent on the conflicts of this change did. Nothing when there was none. */
export function ConflictFixSection() {
  const { id: workspaceId } = useWorkspace();
  const returnTo = useLocation({ select: ({ href }) => href });
  const { change } = useReview().open;
  const agent = useConflictAgent(change.id);
  if (!agent) return null;
  const isBusy = agent.state === 'starting' || agent.state === 'working';
  return (
    <section className={styles.section} aria-label="Conflict fix">
      <div className={styles.header}>
        <span className={styles.heading}>Conflict fix</span>
        <AgentStateMark state={agent.state} />
        <div className={styles.controls}>
          {agent.folder !== null && (
            <ButtonLink
              icon={FileDiff}
              link={
                <Link
                  to="/w/$workspaceId/agents/$agentId"
                  params={{ workspaceId, agentId: agent.id }}
                  search={{ show: 'changes', from: returnTo }}
                />
              }
            >
              Local changes
            </ButtonLink>
          )}
          <ButtonLink
            icon={Bot}
            link={
              <Link
                to="/w/$workspaceId/agents/$agentId"
                params={{ workspaceId, agentId: agent.id }}
                search={{ from: returnTo }}
              />
            }
          >
            Open its agent
          </ButtonLink>
        </div>
      </div>
      {isBusy ? (
        <p className={styles.quiet}>Its summary appears here once it is done.</p>
      ) : (
        <Outcome agent={agent} changeId={change.id} />
      )}
    </section>
  );
}

function Outcome({ agent, changeId }: { agent: Agent; changeId: string }) {
  const { id: workspaceId } = useWorkspace();
  const read = useQuery({
    ...hubQuery(readConflictFixRoute, { params: { workspaceId, changeId } }),
    refetchInterval: askEveryMs,
  });
  const { refetch } = read;
  const [isOpen, setOpen] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it did can differ after each turn.
  useEffect(() => void refetch(), [agent.turn, agent.state, refetch]);

  if (read.error) return <Notice kind="error" title={read.error.message} />;
  if (!read.data) return <ListPlaceholder label="Reading what it did" rows={1} />;
  const { fix } = read.data;
  if (!fix) return null;
  return (
    <>
      {agent.problem && agent.state === 'stopped' && (
        <Notice kind="warning" title="The agent did not go on">
          {agent.problem}
        </Notice>
      )}
      {fix.problem && <Notice kind="warning" title={fix.problem} />}
      {fix.merge && <MergeState merge={fix.merge} agent={agent} />}
      {fix.summary ? (
        <Disclosure title="Summary by the agent" open={isOpen} onOpenChange={setOpen}>
          <Markdown>{fix.summary}</Markdown>
        </Disclosure>
      ) : (
        !fix.problem &&
        fix.merge && (
          <p className={styles.quiet}>
            {agent.state === 'needs_you' || agent.state === 'unclear'
              ? 'It asks you something and has written no summary yet. Open it to answer.'
              : 'It ended without a summary. Open it to see what it did.'}
          </p>
        )
      )}
    </>
  );
}

interface MergeStateProps {
  merge: NonNullable<ConflictFix['merge']>;
  agent: Agent;
}

/** What git says, whatever the agent wrote. */
function MergeState({ merge, agent: { device } }: MergeStateProps) {
  const { isCommitted, isUnderWay, isPushed, pushCommand, isRewritten, isElsewhere, uncommitted } =
    merge;
  const left = [...new Set([...merge.unmerged, ...merge.withMarkers])];
  return (
    <>
      <ul className={styles.facts} aria-label="What Git says">
        <li>
          {isCommitted ? (
            <StatusMark kind="success">Merge committed</StatusMark>
          ) : (
            <StatusMark kind="attention">
              {isUnderWay ? 'Merge not committed' : 'Not merged'}
            </StatusMark>
          )}
        </li>
        {left.length > 0 ? (
          <li>
            <StatusMark kind="failure">Conflicts left in the files</StatusMark>{' '}
            <span>{left.join(', ')}</span>
          </li>
        ) : (
          (isCommitted || isUnderWay) && (
            <li>
              <StatusMark kind="success">No conflict left in the files</StatusMark>
            </li>
          )
        )}
        {uncommitted > 0 && (
          <li>
            <StatusMark kind="attention">
              {uncommitted === 1
                ? '1 file with changes in no commit'
                : `${uncommitted} files with changes in no commit`}
            </StatusMark>
          </li>
        )}
        {isRewritten && (
          <li>
            <StatusMark kind="attention">Earlier commits of the branch were rewritten</StatusMark>
          </li>
        )}
        {isElsewhere && (
          <li>
            <StatusMark kind="attention">The folder is not on the branch any more</StatusMark>
          </li>
        )}
      </ul>
      {isCommitted && isPushed && (
        <p>The merge is pushed. The label goes away once the change is read again.</p>
      )}
      {pushCommand && (
        <div className={styles.push}>
          <p>The merge is only on {device}. When you are happy with it, push it there with:</p>
          <Command label="the push command">{pushCommand}</Command>
        </div>
      )}
    </>
  );
}
