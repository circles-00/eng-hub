import { newPasswordSchema, setUpRoute } from '@eng/contracts';
import { Button, Notice, TextField } from '@eng/ui';
import { useHubMutation } from '../hub/queries';
import { FrontPage } from '../shared/front-page';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { AccountName } from './account-name';
import { repeated } from './repeated-password';
import { SessionState } from './session-state';

const schema = repeated(setUpRoute.body.extend({ password: newPasswordSchema }).shape);

export function SetupPage() {
  return (
    <FrontPage title="Set up eng-system">
      <SessionState expected="needs_setup">{() => <SetupForm />}</SessionState>
    </FrontPage>
  );
}

function SetupForm() {
  const setUp = useHubMutation(setUpRoute);
  const { errors, onSubmit } = useForm(schema, ({ code, password }) =>
    setUp.mutate({ body: { code, password } }),
  );

  return (
    <form className={layout.form} onSubmit={onSubmit} noValidate>
      <TextField
        label="Setup code"
        name="code"
        hint="Printed in the hub's log when it starts, as setupCode."
        error={errors.code}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
      />
      <AccountName />
      <TextField
        label="Password"
        name="password"
        type="password"
        hint="At least 12 characters. A few unrelated words work well."
        error={errors.password}
        autoComplete="new-password"
      />
      <TextField
        label="Repeat the password"
        name="repeat"
        type="password"
        error={errors.repeat}
        autoComplete="new-password"
      />
      {setUp.error && <Notice kind="error" title={setUp.error.message} />}
      <Button variant="main" type="submit" pending={setUp.isPending}>
        Save password and sign in
      </Button>
    </form>
  );
}
