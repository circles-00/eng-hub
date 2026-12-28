import type { Agent, AgentState, Change } from '@eng/contracts';
import { Button, ButtonLink } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Bot, GitMerge } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

/** The last agent that was started on the conflicts of a change, if any. */
export function useConflictAgent(changeId: string): Agent | undefined {
  const { id: workspaceId } = useWorkspace();
  return useAgents(workspaceId).data?.agents.findLast(
    ({ source }) => source?.kind === 'conflicts' && source.changeId === changeId,
  );
}

const words: Record<Exclude<AgentState, 'stopped'>, string> = {
  starting: 'Fixing conflicts',
  working: 'Fixing conflicts',
  needs_you: 'Agent needs you',
  unclear: 'Agent needs you',
  done: 'Agent is done',
  idle: 'Agent is done',
  offline: 'Agent is offline',
};

interface FixConflictsProps {
  change: Pick<Change, 'id' | 'title'>;
  /** False when the change is closed. */
  canStart?: boolean;
}

/** Starts an agent on the conflicts of a change, or leads to the one that is on them. */
export function FixConflicts({ change, canStart = true }: FixConflictsProps) {
  const { id: workspaceId, archived } = useWorkspace();
  const agent = useConflictAgent(change.id);
  const [isStarting, setStarting] = useState(false);
  if (agent && agent.state !== 'stopped') {
    return (
      <ButtonLink
        icon={Bot}
        link={
          <Link to="/w/$workspaceId/agents/$agentId" params={{ workspaceId, agentId: agent.id }} />
        }
      >
        {words[agent.state]}
      </ButtonLink>
    );
  }
  if (!canStart || archived) return null;
  return (
    <>
      <Button
        icon={GitMerge}
        aria-label={`Fix conflicts: ${change.title}`}
        onClick={() => setStarting(true)}
      >
        Fix conflicts
      </Button>
      {isStarting && (
        <StartAgentDialog
          source={{ kind: 'conflicts', changeId: change.id }}
          onClose={() => setStarting(false)}
        />
      )}
    </>
  );
}
