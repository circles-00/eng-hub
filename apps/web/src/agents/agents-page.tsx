import type { Agent } from '@eng/contracts';
import { Button, EmptyState, List, ListRow, PageHeader, Panel } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import { AgentQuestion } from './agent-question';
import { AgentStateMark, inOrder } from './agent-words';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

export function AgentsPage() {
  const workspace = useWorkspacePage('Agents');
  const query = useAgents(workspace.id);
  const [isStarting, setStarting] = useState(false);
  const startButton = !workspace.archived && (
    <Button variant="main" icon={Plus} onClick={() => setStarting(true)}>
      Start agent
    </Button>
  );

  return (
    <>
      <PageHeader title="Agents">
        {query.data && query.data.agents.length > 0 && startButton}
      </PageHeader>
      <Panel flush>
        <Loaded query={query} label="Loading agents">
          {({ agents }) =>
            agents.length === 0 ? (
              <EmptyState title="No agents yet" action={startButton}>
                An agent is Claude at work in one of your projects, on one of your machines. It goes
                on when you close this page.
              </EmptyState>
            ) : (
              <List label="Agents">
                {inOrder(agents).map((agent) => (
                  <AgentRow
                    key={agent.id}
                    workspaceId={workspace.id}
                    agent={agent}
                    canAnswer={!workspace.archived}
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>
      {isStarting && <StartAgentDialog onClose={() => setStarting(false)} />}
    </>
  );
}

interface AgentRowProps {
  workspaceId: string;
  agent: Agent;
  canAnswer: boolean;
}

function AgentRow({ workspaceId, agent, canAnswer }: AgentRowProps) {
  const { id, title, state, doing, problem, repository, device, changedAt } = agent;
  return (
    <ListRow
      mark={<AgentStateMark state={state} />}
      title={title}
      opener={<Link to="/w/$workspaceId/agents/$agentId" params={{ workspaceId, agentId: id }} />}
      detail={[`${repository} on ${device}`, problem ?? doing].filter(Boolean).join('. ')}
      meta={<time dateTime={changedAt}>{formatAgo(changedAt)}</time>}
    >
      {state === 'needs_you' && canAnswer && (
        <AgentQuestion
          workspaceId={workspaceId}
          agent={agent}
          otherwise="Open it to see what it asks."
        />
      )}
    </ListRow>
  );
}
