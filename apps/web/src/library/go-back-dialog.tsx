import { type ProjectChange, projectItemRoutes } from '@eng/contracts';
import { ConfirmDialog } from '@eng/ui';
import { Undo2 } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import { useItemParams } from './item-routes';

/** What a project follows again when it drops its own version. */
export const versionBefore = ({ insteadOf }: Pick<ProjectChange, 'insteadOf'>) =>
  insteadOf === 'default' ? 'the default' : "the workspace's";

interface GoBackDialogProps {
  item: ProjectChange;
  onClose: () => void;
  onDone?: () => void;
}

export function GoBackDialog({ item, onClose, onDone = onClose }: GoBackDialogProps) {
  const params = useItemParams(item.id);
  const goBack = useHubMutation(projectItemRoutes.remove, onDone);
  const before = versionBefore(item);
  return (
    <ConfirmDialog
      title={`Go back to ${before} ${item.name}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: `Use ${before}`, icon: Undo2, danger: true }}
      pending={goBack.isPending}
      problem={goBack.error?.message}
      onConfirm={() => goBack.mutate({ params })}
    >
      <p>
        The project's own version is deleted for good. From then on it follows {before}, also when
        that changes.
      </p>
    </ConfirmDialog>
  );
}
