import { logInRoute } from '@eng/contracts';
import { Button, Notice, TextField } from '@eng/ui';
import { useSearch } from '@tanstack/react-router';
import { KeyRound } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import { FrontPage } from '../shared/front-page';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { AccountName } from './account-name';
import { SessionState } from './session-state';
import { useLogInWithPasskey } from './use-passkeys';

export function LoginPage() {
  const { back } = useSearch({ from: '/login' });
  return (
    <FrontPage title="Sign in to eng-system">
      <SessionState expected="signed_out" back={back}>
        {({ hasPasskey }) => <LoginForm hasPasskey={hasPasskey} />}
      </SessionState>
    </FrontPage>
  );
}

function LoginForm({ hasPasskey }: { hasPasskey: boolean }) {
  const logIn = useHubMutation(logInRoute);
  const withPasskey = useLogInWithPasskey();
  const { errors, onSubmit } = useForm(logInRoute.body, (body) => {
    withPasskey.reset();
    logIn.mutate({ body });
  });
  const problem = logIn.error ?? withPasskey.error;

  return (
    <form className={layout.form} onSubmit={onSubmit} noValidate>
      {hasPasskey && (
        <Button
          variant="main"
          icon={KeyRound}
          pending={withPasskey.isPending}
          onClick={() => {
            logIn.reset();
            withPasskey.mutate();
          }}
        >
          Sign in with a passkey
        </Button>
      )}
      <AccountName />
      <TextField
        label="Password"
        name="password"
        type="password"
        error={errors.password}
        autoComplete="current-password"
      />
      {problem && <Notice kind="error" title={problem.message} />}
      <Button variant={hasPasskey ? 'normal' : 'main'} type="submit" pending={logIn.isPending}>
        Sign in with password
      </Button>
      <p className={layout.muted}>
        Lost it? Run <code>bun run reset-password</code> on the machine that runs the hub.
      </p>
    </form>
  );
}
