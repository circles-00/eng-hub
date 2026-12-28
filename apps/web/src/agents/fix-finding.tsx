import type { Remark } from '@eng/contracts';
import { Button, ButtonLink } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { AgentStateMark } from './agent-words';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

interface FixFindingProps {
  changeId: string;
  finding: Remark;
}

/** Starts an agent on a finding, or leads to the one that is on it. */
export function FixFinding({ changeId, finding }: FixFindingProps) {
  const { id: workspaceId, archived } = useWorkspace();
  const agents = useAgents(workspaceId);
  const [isStarting, setStarting] = useState(false);
  const agent = agents.data?.agents.findLast(
    ({ source }) => source.kind === 'findings' && source.remarkIds.includes(finding.id),
  );
  if (agent) {
    return (
      <>
        <ButtonLink
          icon={Bot}
          link={
            <Link
              to="/w/$workspaceId/agents/$agentId"
              params={{ workspaceId, agentId: agent.id }}
            />
          }
        >
          Open its agent
        </ButtonLink>
        <AgentStateMark state={agent.state} />
      </>
    );
  }
  if (archived || finding.decision === 'dismissed') return null;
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
