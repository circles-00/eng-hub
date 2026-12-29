import type { Agent, Change } from '@eng/contracts';
import { Button } from '@eng/ui';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { AgentLink } from './agent-link';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

/** The last agent that got comments of a change, or all of these comments. */
export function useCommentAgent(
  changeId: string,
  threadIds: readonly string[] = [],
): Agent | undefined {
  const { id: workspaceId } = useWorkspace();
  return useAgents(workspaceId).data?.agents.findLast(
    ({ comments }) =>
      comments?.changeId === changeId && threadIds.every((id) => comments.threadIds.includes(id)),
  );
}

interface FixCommentsProps {
  change: Pick<Change, 'id' | 'title'>;
  threadIds: string[];
  label?: string;
  /** Offers it also when an agent has them all, as after a fix that was not right. */
  again?: boolean;
  /** For a row that can go away while the dialog is open. */
  onStart?: () => void;
}

/** Leads to the agent that is on all of these comments, or gives them to one. */
export function FixComments({
  change,
  threadIds,
  label = 'Fix with AI',
  again = false,
  onStart,
}: FixCommentsProps) {
  const { archived } = useWorkspace();
  const agent = useCommentAgent(change.id, threadIds);
  const [isStarting, setStarting] = useState(false);
  // The dialog stays until it is done, also once the agent has them.
  if (!again && !isStarting && agent && agent.state !== 'stopped')
    return <AgentLink agent={agent} doing="Fixing comments" />;
  if (archived || threadIds.length === 0) return null;
  return (
    <>
      <Button icon={Bot} onClick={onStart ?? (() => setStarting(true))}>
        {label}
      </Button>
      {isStarting && (
        <StartAgentDialog
          source={{ kind: 'comments', changeId: change.id, threadIds }}
          onClose={() => setStarting(false)}
        />
      )}
    </>
  );
}
