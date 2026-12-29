import type { Agent, AgentState, Change } from '@eng/contracts';
import { Button, ButtonLink } from '@eng/ui';
import { Link, useLocation } from '@tanstack/react-router';
import { Bot, GitMerge } from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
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
}

/** Leads to the agent that is on the conflicts of a change, or starts one. */
export function FixConflicts({ change }: FixConflictsProps) {
  const { id: workspaceId } = useWorkspace();
  const returnTo = useLocation({ select: ({ href }) => href });
  const agent = useConflictAgent(change.id);
  if (!agent || agent.state === 'stopped') return <StartConflictFix change={change} />;
  return (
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
      {words[agent.state]}
    </ButtonLink>
  );
}

/** Nothing while an agent is on them. */
export function StartConflictFix({ change }: FixConflictsProps) {
  const { archived } = useWorkspace();
  const agent = useConflictAgent(change.id);
  const [isStarting, setStarting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (archived || (agent && agent.state !== 'stopped')) return null;
  return (
    <>
      <Button
        ref={button}
        icon={GitMerge}
        aria-label={`Fix conflicts: ${change.title}`}
        onClick={() => setStarting(true)}
      >
        Fix conflicts
      </Button>
      {isStarting && (
        <StartAgentDialog
          source={{ kind: 'conflicts', changeId: change.id }}
          onClose={() => {
            // The dialog only gives the focus back to what it opened on, and that was another
            // dialog. This one holds the focus until it is gone.
            flushSync(() => setStarting(false));
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}
