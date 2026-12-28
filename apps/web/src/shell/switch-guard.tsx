import type { Workspace } from '@eng/contracts';
import { ConfirmDialog } from '@eng/ui';
import { useBlocker } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';

/** Asks before a switch to another workspace discards what was typed. */
export function SwitchGuard({ workspaces }: { workspaces: readonly Workspace[] }) {
  const { status, current, next, proceed, reset } = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      'workspaceId' in current.params &&
      'workspaceId' in next.params &&
      current.params.workspaceId !== next.params.workspaceId &&
      hasUnsavedInput(),
    enableBeforeUnload: false,
    withResolver: true,
  });
  const nameOf = (location: typeof current) =>
    workspaces.find(
      ({ id }) =>
        location && 'workspaceId' in location.params && id === location.params.workspaceId,
    )?.name;

  return (
    <ConfirmDialog
      title="Discard what you typed?"
      open={status === 'blocked'}
      onOpenChange={() => reset?.()}
      confirm={{ label: 'Discard and switch', icon: Trash2, danger: true }}
      onConfirm={() => proceed?.()}
    >
      <p>
        It is not saved in {nameOf(current) ?? 'this workspace'}, and does not come along to{' '}
        {nameOf(next) ?? 'the other one'}.
      </p>
    </ConfirmDialog>
  );
}

/** Forms here leave their values to the browser, which knows what they started with. */
function hasUnsavedInput(): boolean {
  return [...document.querySelectorAll<HTMLInputElement>('form :is(input, textarea)')].some(
    (field) =>
      field.type === 'radio' || field.type === 'checkbox'
        ? field.checked !== field.defaultChecked
        : field.value !== field.defaultValue,
  );
}
