import type { TerminalInput } from '@eng/contracts';
import { Button, TextField } from '@eng/ui';
import { CornerDownLeft } from 'lucide-react';
import type { SubmitEvent } from 'react';
import styles from './terminals.module.css';

/** Tapping a terminal opens no keyboard, so a phone types a line here. */
export function ShellInput({ onSend }: { onSend: (input: TerminalInput) => void }) {
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const text = String(new FormData(form).get('line') ?? '');
    onSend({ type: 'keys', text: `${text}\r` });
    form.reset();
  }
  return (
    <form className={styles.input} onSubmit={submit}>
      <TextField
        label="Type in the shell"
        hideLabel
        placeholder="Type in the shell"
        name="line"
        maxLength={4_000}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <Button variant="main" type="submit" icon={CornerDownLeft}>
        Run
      </Button>
    </form>
  );
}
