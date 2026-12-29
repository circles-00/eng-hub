import { type ProjectChange, projectItemRoutes } from '@eng/contracts';
import { ConfirmDialog } from '@eng/ui';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import { useItemParams } from './item-routes';

/** What a project follows again when it drops its own version. */
export const versionBefore = ({ insteadOf }: Pick<ProjectChange, 'insteadOf'>) =>
  insteadOf === 'default' ? 'the default' : "the workspace's";

/** Says that somebody else saved it while a dialog asked about deleting it. */
export const changedMeanwhile =
  'It was changed elsewhere since you opened this. Nothing was deleted. Close this and read it first.';

interface GoBackDialogProps {
  item: ProjectChange;
  onClose: () => void;
  onDone?: () => void;
}

export function GoBackDialog({ item, onClose, onDone = onClose }: GoBackDialogProps) {
  const params = useItemParams(item.id);
  const goBack = useHubMutation(projectItemRoutes.remove, onDone);
  const before = versionBefore(item);
  const [basedOn] = useState(item.changedAt);
  const changed = item.changedAt === basedOn ? undefined : changedMeanwhile;
  return (
    <ConfirmDialog
      title={`Go back to ${before} ${item.name}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: `Use ${before}`, icon: Undo2, danger: true }}
      pending={goBack.isPending}
      changed={changed}
      problem={changed ? undefined : goBack.error?.message}
      onConfirm={() => goBack.mutate({ params, query: { basedOn } })}
    >
      <p>
        The project's own version is deleted for good. From then on it follows {before}, also when
        that changes.
      </p>
    </ConfirmDialog>
  );
}
