import type { Agent, Change } from '@eng/contracts';
import { Button } from '@eng/ui';
import { GitMerge } from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useWorkspace } from '../shell/workspace';
import { AgentLink } from './agent-link';
import { StartAgentDialog } from './start-agent-dialog';
import { useAgents } from './use-agents';

/** The last agent that was started on the conflicts of a change, if any. */
export function useConflictAgent(changeId: string): Agent | undefined {
  const { id: workspaceId } = useWorkspace();
  return useAgents(workspaceId).data?.agents.findLast(
    ({ source }) => source?.kind === 'conflicts' && source.changeId === changeId,
  );
}

interface FixConflictsProps {
  change: Pick<Change, 'id' | 'title'>;
}

/** Leads to the agent that is on the conflicts of a change, or starts one. */
export function FixConflicts({ change }: FixConflictsProps) {
  const agent = useConflictAgent(change.id);
  if (!agent || agent.state === 'stopped') return <StartConflictFix change={change} />;
  return <AgentLink agent={agent} doing="Fixing conflicts" />;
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
