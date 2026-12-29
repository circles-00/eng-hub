import type { Agent, AgentState } from '@eng/contracts';
import { ButtonLink } from '@eng/ui';
import { Link, useLocation } from '@tanstack/react-router';
import { Bot } from 'lucide-react';
import { useWorkspace } from '../shell/workspace';

const words: Record<Exclude<AgentState, 'starting' | 'working'>, string> = {
  needs_you: 'Agent needs you',
  unclear: 'Agent needs you',
  done: 'Agent is done',
  idle: 'Agent is done',
  offline: 'Agent is offline',
  stopped: 'Agent is stopped',
};

interface AgentLinkProps {
  agent: Agent;
  /** What it says while the agent is at work. */
  doing: string;
}

/** Leads to the agent that is on something, and says how far it is. */
export function AgentLink({ agent: { id, state }, doing }: AgentLinkProps) {
  const { id: workspaceId } = useWorkspace();
  const returnTo = useLocation({ select: ({ href }) => href });
  return (
    <ButtonLink
      icon={Bot}
      link={
        <Link
          to="/w/$workspaceId/agents/$agentId"
          params={{ workspaceId, agentId: id }}
          search={{ from: returnTo }}
        />
      }
    >
      {state === 'starting' || state === 'working' ? doing : words[state]}
    </ButtonLink>
  );
}
