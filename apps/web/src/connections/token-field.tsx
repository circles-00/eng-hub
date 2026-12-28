import { TextField } from '@eng/ui';

export function TokenField({ error }: { error: string | undefined }) {
  return (
    <TextField
      label="Token"
      name="token"
      type="password"
      hint="Stored encrypted. The hub never shows it again."
      error={error}
      // Browsers ignore "off" for passwords, and would offer the hub's own.
      autoComplete="new-password"
      spellCheck={false}
    />
  );
}
