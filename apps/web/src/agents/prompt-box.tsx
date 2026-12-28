import { type Agent, sendPromptRoute } from '@eng/contracts';
import { Button, Notice, TextArea } from '@eng/ui';
import { SendHorizontal } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useHubMutation } from '../hub/queries';
import { useDraft } from '../shared/use-draft';
import styles from './agent-page.module.css';

/** For phones, where typing in a terminal is hard. What is typed is kept until it was sent. */
export function PromptBox({ workspaceId, agent }: { workspaceId: string; agent: Agent }) {
  const draft = useDraft(`agent.${agent.id}`, '');
  const send = useHubMutation(sendPromptRoute, draft.discard);
  const isEmpty = draft.text.trim() === '';

  function submit() {
    if (isEmpty || send.isPending) return;
    send.mutate({ params: { workspaceId, agentId: agent.id }, body: { text: draft.text } });
  }

  function pressKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit();
  }

  return (
    <div className={styles.prompt}>
      {send.error && (
        <Notice kind="error" title={send.error.message}>
          Your text is still here.
        </Notice>
      )}
      <div className={styles.promptRow}>
        <TextArea
          label="Prompt"
          hideLabel
          placeholder="Tell it what to do"
          rows={1}
          value={draft.text}
          readOnly={send.isPending}
          onChange={(event) => draft.change(event.target.value)}
          onKeyDown={pressKey}
        />
        <Button
          variant="main"
          icon={SendHorizontal}
          disabled={isEmpty}
          pending={send.isPending}
          onClick={submit}
        >
          Send
        </Button>
      </div>
    </div>
  );
}
