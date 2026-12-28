import { type Connection, replaceTokenRoute } from '@eng/contracts';
import { Button, Dialog, Notice } from '@eng/ui';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { serviceNames } from './services';
import { TokenField } from './token-field';
import { TokenGuide } from './token-guide';

const formId = 'replace-token';

interface ReplaceTokenDialogProps {
  workspaceId: string;
  connection: Connection;
  onClose: () => void;
}

export function ReplaceTokenDialog({
  workspaceId,
  connection: { id, label, service, address },
  onClose,
}: ReplaceTokenDialogProps) {
  const replace = useHubMutation(replaceTokenRoute, onClose);
  const { errors, onSubmit } = useForm(replaceTokenRoute.body, (body) =>
    replace.mutate({ params: { workspaceId, connectionId: id }, body }),
  );

  return (
    <Dialog
      title={`Replace the token of ${label}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={replace.isPending}>
            Replace token
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <p>The hub forgets the {serviceNames[service]} token it has now.</p>
        <TokenGuide service={service} address={address ?? ''} />
        <TokenField error={errors.token} />
        {replace.error && <Notice kind="error" title={replace.error.message} />}
      </form>
    </Dialog>
  );
}
