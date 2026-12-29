import { type Agent, readCommentFixRoute } from '@eng/contracts';
import { Command, ListPlaceholder, Notice, StatusMark } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useCommentAgent } from '../agents/fix-comments';
import { hubQuery } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import { FixSection, FolderFacts } from './fix-section';
import styles from './fix-section.module.css';
import { useReview } from './review-context';

/** Nobody tells the hub when the user commits or pushes by hand. */
const askEveryMs = 60_000;

/** What the last agent on the comments of this change did. Nothing when there was none. */
export function CommentFixSection() {
  const { change } = useReview().open;
  const agent = useCommentAgent(change.id);
  if (!agent) return null;
  const isBusy = agent.state === 'starting' || agent.state === 'working';
  return (
    <FixSection title="Comment fix" agent={agent}>
      {isBusy ? (
        <p className={styles.quiet}>What it did appears here once it is done.</p>
      ) : (
        <Outcome agent={agent} changeId={change.id} />
      )}
    </FixSection>
  );
}

function Outcome({ agent, changeId }: { agent: Agent; changeId: string }) {
  const { id: workspaceId } = useWorkspace();
  const read = useQuery({
    ...hubQuery(readCommentFixRoute, { params: { workspaceId, changeId } }),
    refetchInterval: askEveryMs,
  });
  const { refetch } = read;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it did can differ after each turn.
  useEffect(() => void refetch(), [agent.turn, agent.state, refetch]);

  if (read.error) return <Notice kind="error" title={read.error.message} />;
  if (!read.data) return <ListPlaceholder label="Reading what it did" rows={1} />;
  const { fix } = read.data;
  if (!fix) return null;
  const { work } = fix;
  return (
    <>
      {agent.problem && agent.state === 'stopped' && (
        <Notice kind="warning" title="The agent did not go on">
          {agent.problem}
        </Notice>
      )}
      {fix.problem && <Notice kind="warning" title={fix.problem} />}
      {work && (
        <ul className={styles.facts} aria-label="What Git says">
          <li>
            {!work.hasCommits ? (
              <StatusMark kind="idle">No commits yet</StatusMark>
            ) : work.isPushed ? (
              <StatusMark kind="success">Its commits are pushed</StatusMark>
            ) : (
              <StatusMark kind="attention">Commits not pushed</StatusMark>
            )}
          </li>
          <FolderFacts {...work} />
        </ul>
      )}
      {work?.hasCommits && work.isPushed && (
        <p>The comments count as answered once the change is read again.</p>
      )}
      {work?.pushCommand && (
        <div className={styles.push}>
          <p>
            The commits are only on {agent.device}. When you are happy with them, push them there
            with:
          </p>
          <Command label="the push command">{work.pushCommand}</Command>
        </div>
      )}
    </>
  );
}
