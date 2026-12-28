import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';
import { Dialog } from './dialog';
import { Notice } from './notice';

interface ConfirmDialogProps {
  /** The question, naming what it is about: "Stop this agent?" */
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What happens, where, and whether it can be undone. */
  children: ReactNode;
  /** The label repeats the action, never "OK" or "Yes". */
  confirm: { label: string; icon: LucideIcon; danger?: boolean };
  onConfirm: () => void;
  pending?: boolean;
  /** Why it failed. It can be tried again. */
  problem?: string | undefined;
  /** What changed since the dialog opened. It can no longer be confirmed. */
  changed?: string | undefined;
}

/** Asks before a deletion, or before anything is sent to another service. */
export function ConfirmDialog({
  title,
  open,
  onOpenChange,
  children,
  confirm,
  onConfirm,
  pending = false,
  problem,
  changed,
}: ConfirmDialogProps) {
  // Enter confirms, except where that would destroy something.
  const startsOnCancel = confirm.danger || changed !== undefined;

  return (
    <Dialog
      title={title}
      open={open}
      onOpenChange={onOpenChange}
      actions={
        <>
          <Button
            data-focus-first={startsOnCancel || undefined}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            variant={confirm.danger ? 'danger-filled' : 'main'}
            icon={confirm.icon}
            pending={pending}
            disabled={changed !== undefined}
            data-focus-first={!startsOnCancel || undefined}
            onClick={onConfirm}
          >
            {confirm.label}
          </Button>
        </>
      }
    >
      {children}
      {changed && <Notice kind="warning" title={changed} />}
      {problem && <Notice kind="error" title={problem} />}
    </Dialog>
  );
}
