import type { TimeEntry } from '@eng/contracts';
import { Button } from '@eng/ui';
import { ClockPlus } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { type LoggedTicket, TimeEntryDialog } from './time-entry-dialog';

interface LogTimeButtonProps {
  /** Without one, the user chooses it. */
  ticket?: LoggedTicket;
  /** The day to start with instead of today. */
  day?: string;
  main?: boolean;
  onSaved?: (entry: TimeEntry) => void;
}

export function LogTimeButton({ ticket, day, main = false, onSaved }: LogTimeButtonProps) {
  const workspace = useWorkspace();
  const [isOpen, setIsOpen] = useState(false);
  if (workspace.archived) return null;
  return (
    <>
      <Button
        variant={main ? 'main' : 'normal'}
        icon={ClockPlus}
        aria-label={ticket && !main ? `Log time on ${ticket.key}` : undefined}
        onClick={() => setIsOpen(true)}
      >
        Log time
      </Button>
      {isOpen && (
        <TimeEntryDialog
          workspaceId={workspace.id}
          {...(ticket && { ticket })}
          day={day}
          onClose={() => setIsOpen(false)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}
