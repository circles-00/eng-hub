import { removeWaitingRoute, type UnsentPrompt } from '@eng/contracts';
import { Command, IconButton, Notice } from '@eng/ui';
import { X } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import styles from './agents.module.css';

interface UnsentPromptsProps {
  workspaceId: string;
  prompts: readonly UnsentPrompt[];
}

/** Gives back what waited for sessions that ended before it was sent. */
export function UnsentPrompts({ workspaceId, prompts }: UnsentPromptsProps) {
  const remove = useHubMutation(removeWaitingRoute);
  if (prompts.length === 0) return null;

  return (
    <Notice kind="warning" title="A session ended before these messages were sent">
      <ul className={styles.unsent}>
        {prompts.map((prompt) => (
          <li key={prompt.id}>
            <Command label="the message">{prompt.text}</Command>
            <IconButton
              label={`Remove: ${prompt.text.slice(0, 40)}`}
              icon={X}
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate({
                  params: { workspaceId, agentId: prompt.agentId },
                  body: { promptId: prompt.id },
                })
              }
            />
            {prompt.problem && <p>{prompt.problem}</p>}
          </li>
        ))}
      </ul>
      {remove.error?.message}
    </Notice>
  );
}
