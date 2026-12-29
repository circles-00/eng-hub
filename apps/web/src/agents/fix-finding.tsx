import type { Agent, Remark } from '@eng/contracts';
import { Button, ButtonLink } from '@eng/ui';
import { Link, useLocation } from '@tanstack/react-router';
import { Bot, FileDiff } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { AgentStateMark } from './agent-words';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

interface FixFindingProps {
  changeId: string;
  finding: Remark;
  /** False when the change is closed or the workspace is archived; existing links still show. */
  canStart?: boolean;
}

/** The most recent agent started to fix this finding, if any. */
export function agentForFinding(
  agents: readonly Agent[] | undefined,
  findingId: string,
): Agent | undefined {
  return agents?.findLast(
    ({ source }) => source?.kind === 'findings' && source.remarkIds.includes(findingId),
  );
}

/** Starts an agent on a finding, or leads to the one that is on it and its diff. */
export function FixFinding({ changeId, finding, canStart = true }: FixFindingProps) {
  const { id: workspaceId, archived } = useWorkspace();
  const returnTo = useLocation({ select: ({ href }) => href });
  const agents = useAgents(workspaceId);
  const [isStarting, setStarting] = useState(false);
  const agent = agentForFinding(agents.data?.agents, finding.id);
  if (agent) {
    return (
      <>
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
          View its diff
        </ButtonLink>
        <AgentStateMark state={agent.state} />
      </>
    );
  }
  if (!canStart || archived || finding.decision === 'dismissed') return null;
  return (
    <>
      <Button icon={Bot} onClick={() => setStarting(true)}>
        Fix this
      </Button>
      {isStarting && (
        <StartAgentDialog
          source={{ kind: 'findings', changeId, remarkIds: [finding.id] }}
          onClose={() => setStarting(false)}
        />
      )}
    </>
  );
}
