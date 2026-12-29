import type { Machine } from '@eng/contracts';
import { Button } from '@eng/ui';
import { Wrench } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { buildFixPrompt } from './fix-prompt';
import { StartAgentDialog } from './start-agent-dialog';

interface FixWithAgentButtonProps {
  machine: Pick<Machine, 'id' | 'device' | 'online'>;
  toolName: string;
  problem: string;
  commandHint?: string | null | undefined;
  label?: string | undefined;
}

export function FixWithAgentButton({
  machine,
  toolName,
  problem,
  commandHint,
  label = 'Fix with an agent',
}: FixWithAgentButtonProps) {
  const workspace = useWorkspace();
  const [open, setOpen] = useState(false);

  if (workspace.archived || machine.online === false) return null;

  return (
    <>
      <Button
        icon={Wrench}
        onClick={() => setOpen(true)}
        aria-label={`${label}: ${toolName} on ${machine.device}`}
      >
        {label}
      </Button>
      {open && (
        <StartAgentDialog
          source={{ kind: 'fix', target: `${toolName} on ${machine.device}` }}
          initialMachineId={machine.id}
          initialDirectory="~"
          initialPrompt={buildFixPrompt({
            device: machine.device,
            toolName,
            problem,
            commandHint,
          })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
