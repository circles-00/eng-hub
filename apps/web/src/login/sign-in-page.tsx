import { logOutRoute } from '@eng/contracts';
import { Button, PageHeader } from '@eng/ui';
import { LogOut } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import { PasskeysPanel } from './passkeys-panel';
import { PasswordPanel } from './password-panel';
import { SessionsPanel } from './sessions-panel';

export function SignInPage() {
  useWorkspacePage('Sign-in');
  const logOut = useHubMutation(logOutRoute);
  return (
    <>
      <PageHeader title="Sign-in">
        <Button icon={LogOut} pending={logOut.isPending} onClick={() => logOut.mutate({})}>
          Sign out
        </Button>
      </PageHeader>
      <SessionsPanel />
      <PasskeysPanel />
      <PasswordPanel />
    </>
  );
}
