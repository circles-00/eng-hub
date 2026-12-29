import {
  type Agent,
  removeWaitingRoute,
  sendWaitingRoute,
  type WaitingPrompt,
} from '@eng/contracts';
import { Button, IconButton, Notice } from '@eng/ui';
import { ChevronDown, ChevronUp, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import { useMeantPresses } from './use-meant-presses';
import styles from './waiting-prompts.module.css';

interface WaitingPromptsProps {
  workspaceId: string;
  agent: Agent;
  /** The one that the box is sending right now, which shows there. */
  inBox: string | undefined;
  /** Gets the text of one that was taken back. */
  onTakenBack: (text: string) => void;
}

/** More than these are one line until the user opens it. */
const shownAtOnce = 2;

/** What the user sent while the agent was at work, in the order it goes there. */
export function WaitingPrompts(props: WaitingPromptsProps) {
  const { workspaceId, agent, inBox, onTakenBack } = props;
  const { state } = agent;
  const waiting = agent.waiting.filter(({ id }) => id !== inBox);
  const params = { workspaceId, agentId: agent.id };
  const [isOpen, setOpen] = useState(false);
  /** The one whose text shows in full. */
  const [read, setRead] = useState<string>();
  const send = useHubMutation(sendWaitingRoute);
  const remove = useHubMutation(removeWaitingRoute);
  // The next one moves under the finger once one is gone.
  const { watch, isMeant } = useMeantPresses(waiting.map(({ id }) => id).join() || undefined);
  if (waiting.length === 0) return null;
  const canSend = state === 'working' || state === 'idle' || state === 'done';
  const isHeld = waiting[0]?.state === 'held';
  const isFolded = waiting.length > shownAtOnce && !isOpen;
  // One that needs the user is not hidden.
  const shown = isFolded ? waiting.filter(({ state: each }) => each === 'held') : waiting;
  const problem = send.error ?? remove.error;

  function sendNow(promptId: string | null) {
    if (isMeant()) send.mutate({ params, body: { promptId } });
  }

  function takeBack({ id, text }: WaitingPrompt) {
    if (!isMeant()) return;
    remove.mutate({ params, body: { promptId: id } }, { onSuccess: () => onTakenBack(text) });
  }

  return (
    <section className={styles.waiting} aria-label="Waiting messages" {...watch}>
      {waiting.length > 1 && (
        <div className={styles.row}>
          {waiting.length > shownAtOnce ? (
            <button
              type="button"
              className={styles.count}
              aria-expanded={isOpen}
              onClick={() => setOpen(!isOpen)}
            >
              {isOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronUp size={16} aria-hidden />}
              {waiting.length} messages wait
            </button>
          ) : (
            <span className={styles.text}>{waiting.length} messages wait</span>
          )}
          {canSend && !isHeld && (
            <Button variant="quiet" disabled={send.isPending} onClick={() => sendNow(null)}>
              Send all now
            </Button>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <ol>
          {shown.map((prompt) => {
            const isFirst = prompt === waiting[0];
            const { id, text, state: own, problem: why } = prompt;
            const isSending =
              own === 'sending' || (send.isPending && send.variables.body.promptId === id);
            return (
              <li key={id} className={styles.row} data-held={own === 'held' || undefined}>
                <button
                  type="button"
                  className={styles.about}
                  aria-expanded={read === id}
                  onClick={() => setRead(read === id ? undefined : id)}
                >
                  <span className={styles.text}>{text}</span>
                  <span className={styles.state}>
                    {own === 'held'
                      ? why
                      : isSending
                        ? 'Sending'
                        : isHeld
                          ? 'Waits for the first one'
                          : 'Waiting'}
                  </span>
                </button>
                {/* None passes the one before it, so the others go with “Send all now”. */}
                {canSend && isFirst && (
                  <Button
                    variant="quiet"
                    aria-label={`${own === 'held' ? 'Send again' : 'Send now'}: ${text}`}
                    pending={isSending}
                    onClick={() => sendNow(id)}
                  >
                    {own === 'held' ? 'Send again' : 'Send now'}
                  </Button>
                )}
                <IconButton
                  label={`Take back: ${text.slice(0, 40)}`}
                  icon={Undo2}
                  disabled={isSending || remove.isPending}
                  onClick={() => takeBack(prompt)}
                />
              </li>
            );
          })}
        </ol>
      )}
      {problem && <Notice kind="error" title={problem.message} />}
    </section>
  );
}
