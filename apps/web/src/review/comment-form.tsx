import { Button, Notice, TextArea } from '@eng/ui';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { HubError } from '../hub/call-hub';
import layout from '../shared/layout.module.css';
import styles from './notes.module.css';
import { useReview } from './review-context';

interface CommentFormProps {
  label: string;
  /** Under which name the text is kept while it is typed. */
  name: string;
  save: { label: string; run: (text: string) => Promise<unknown> };
}

export function CommentForm({ label, name, save }: CommentFormProps) {
  const { typed, focusKey } = useReview();
  const text = typed.typed[name] ?? '';
  const [problem, setProblem] = useState<string>();
  const [isPending, setPending] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const wantsFocus = focusKey === name;
  useEffect(() => {
    if (wantsFocus) field.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [wantsFocus]);

  async function submit() {
    if (text.trim() === '' || isPending) return;
    setPending(true);
    setProblem(undefined);
    try {
      await save.run(text.trim());
      typed.clear(name);
    } catch (error) {
      if (!(error instanceof HubError)) throw error;
      setProblem(error.message);
      setPending(false);
    }
  }

  function pressKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit();
    if (event.key === 'Escape' && text === '') typed.clear(name);
  }

  return (
    <div ref={field} className={styles.form}>
      <TextArea
        label={label}
        value={text}
        maxLength={60_000}
        onChange={(event) => typed.set(name, event.target.value)}
        onKeyDown={pressKey}
      />
      {problem && (
        <Notice kind="error" title={problem}>
          Your text is still here.
        </Notice>
      )}
      <div className={layout.actions}>
        <Button disabled={text.trim() === ''} pending={isPending} onClick={submit}>
          {save.label}
        </Button>
        <Button variant="quiet" onClick={() => typed.clear(name)}>
          {text === '' ? 'Cancel' : 'Discard'}
        </Button>
      </div>
    </div>
  );
}
