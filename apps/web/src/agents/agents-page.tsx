import type { Agent } from '@eng/contracts';
import { Button, EmptyState, List, ListGroup, ListRow, PageHeader, Panel } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import { AgentQuestion } from './agent-question';
import { AgentStateMark, inOrder, placeOf } from './agent-words';
import { StartAgentDialog } from './start-agent-dialog';
import { UnsentPrompts } from './unsent-prompts';
import { useAgents } from './use-agents';
import { useQuestion } from './use-question';
import { UserQuestionsPanel, useUserQuestions } from './user-questions';

export function AgentsPage() {
  const workspace = useWorkspacePage('Agents');
  const query = useAgents(workspace.id);
  const questions = useUserQuestions(workspace.id).data?.questions ?? [];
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
      <UnsentPrompts workspaceId={workspace.id} prompts={query.data?.unsent ?? []} />
      {questions.length > 0 && (
        <UserQuestionsPanel
          workspaceId={workspace.id}
          questions={questions}
          canAnswer={!workspace.archived}
        />
      )}
      <Panel flush>
        <Loaded query={query} label="Loading agents">
          {({ agents }) =>
            agents.length === 0 ? (
              <EmptyState title="No agents yet" action={startButton}>
                An agent is Claude Code, Codex or Antigravity at work in one of your projects, on
                one of your machines. It goes on when you close this page. Sessions that you start
                there yourself show here too.
              </EmptyState>
            ) : (
              <List label="Agents">
                {groupsOf(agents).map(({ title, agents: inGroup }) => (
                  <ListGroup key={title} title={title} count={inGroup.length}>
                    {inGroup.map((agent) => (
                      <AgentRow
                        key={agent.id}
                        workspaceId={workspace.id}
                        agent={agent}
                        canAnswer={!workspace.archived}
                      />
                    ))}
                  </ListGroup>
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

/** Those of the workspace's projects come first, and then what else runs on each machine. */
function groupsOf(agents: readonly Agent[]) {
  const groups = new Map<string, Agent[]>();
  const titleOf = ({ repository, device }: Agent) =>
    repository === null ? `Other on ${device}` : 'In your projects';
  const ordered = inOrder(agents);
  for (const agent of [
    ...ordered.filter(({ repository }) => repository !== null),
    ...ordered.filter(({ repository }) => repository === null),
  ]) {
    const title = titleOf(agent);
    groups.set(title, [...(groups.get(title) ?? []), agent]);
  }
  return [...groups].map(([title, inGroup]) => ({ title, agents: inGroup }));
}

interface AgentRowProps {
  workspaceId: string;
  agent: Agent;
  canAnswer: boolean;
}

function AgentRow({ workspaceId, agent, canAnswer }: AgentRowProps) {
  const { id, title, state, doing, problem, outside, changedAt } = agent;
  return (
    <ListRow
      mark={<AgentStateMark state={state} />}
      title={title}
      opener={<Link to="/w/$workspaceId/agents/$agentId" params={{ workspaceId, agentId: id }} />}
      detail={[placeOf(agent), outside && 'Started elsewhere', problem ?? doing]
        .filter(Boolean)
        .join('. ')}
      meta={<time dateTime={changedAt}>{formatAgo(changedAt)}</time>}
    >
      {state === 'needs_you' && canAnswer && (
        <RowQuestion workspaceId={workspaceId} agent={agent} />
      )}
    </ListRow>
  );
}

function RowQuestion({ workspaceId, agent }: Pick<AgentRowProps, 'workspaceId' | 'agent'>) {
  return (
    <AgentQuestion
      workspaceId={workspaceId}
      agent={agent}
      asked={useQuestion(workspaceId, agent)}
      otherwise={<p>Open it to see what it asks.</p>}
    />
  );
}
