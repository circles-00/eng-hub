import { changePasswordRoute } from '@eng/contracts';
import { Button, Notice, Panel, TextField } from '@eng/ui';
import { useRef } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { AccountName } from './account-name';
import { repeated } from './repeated-password';

const schema = repeated(changePasswordRoute.body.shape);

export function PasswordPanel() {
  const form = useRef<HTMLFormElement>(null);
  const change = useHubMutation(changePasswordRoute, () => form.current?.reset());
  const { errors, onSubmit } = useForm(schema, ({ current, password }) =>
    change.mutate({ body: { current, password } }),
  );

  return (
    <Panel title="Password">
      <form ref={form} className={layout.form} onSubmit={onSubmit} noValidate>
        <AccountName />
        <TextField
          label="Current password"
          name="current"
          type="password"
          error={errors.current}
          autoComplete="current-password"
        />
        <TextField
          label="New password"
          name="password"
          type="password"
          hint="At least 12 characters. Every other device is signed out."
          error={errors.password}
          autoComplete="new-password"
        />
        <TextField
          label="Repeat the new password"
          name="repeat"
          type="password"
          error={errors.repeat}
          autoComplete="new-password"
        />
        {change.error && <Notice kind="error" title={change.error.message} />}
        {change.isSuccess && (
          <Notice kind="info" title="Password changed. Every other device is signed out." />
        )}
        <Button type="submit" pending={change.isPending}>
          Change password
        </Button>
      </form>
    </Panel>
  );
}
