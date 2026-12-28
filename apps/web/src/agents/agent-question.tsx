import { type Agent, answerQuestionRoute, interruptAgentRoute } from '@eng/contracts';
import { Button, ListPlaceholder, Notice } from '@eng/ui';
import { Check, Square, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useHubMutation } from '../hub/queries';
import styles from './agent-question.module.css';
import { useMeantPresses } from './use-meant-presses';
import type { AskedQuestion } from './use-question';

interface AgentQuestionProps {
  workspaceId: string;
  agent: Agent;
  asked: AskedQuestion;
  /** What to do when only the terminal can show what it asks. */
  otherwise: ReactNode;
}

/** What an agent asks or a command shows, with everything that can be pressed as buttons. */
export function AgentQuestion({ workspaceId, agent, asked, otherwise }: AgentQuestionProps) {
  const params = { workspaceId, agentId: agent.id };
  const { query, question } = asked;
  const answer = useHubMutation(answerQuestionRoute);
  const interrupt = useHubMutation(interruptAgentRoute);
  const { watch, isMeant } = useMeantPresses(question?.id);
  const given = answer.isError ? undefined : answer.variables?.body;
  const isGiven = given !== undefined && given.questionId === question?.id;
  const isAsking = agent.state === 'needs_you';

  if (query.isPending) return <ListPlaceholder label="Reading what it shows" rows={1} />;
  const problem = answer.error ?? interrupt.error ?? query.error;

  function press(questionId: string, key: string) {
    if (!isMeant() || isGiven) return;
    answer.mutate(
      { params, body: { questionId, key } },
      // One list can open another.
      { onSuccess: asked.look, onError: () => void query.refetch() },
    );
  }

  const isScreen = question?.kind === 'screen';
  // Stop does the same as Escape there.
  const actions = question?.actions.filter(({ key }) => !isAsking || key !== 'esc') ?? [];
  return (
    <div className={styles.question} data-kind={question?.kind} {...watch}>
      {question ? (
        <>
          {question.text && (
            <section
              className={styles.asked}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
              tabIndex={0}
              aria-label={isScreen ? 'What it shows' : 'What it asks'}
            >
              {question.text}
            </section>
          )}
          {question.leftOut.length > 0 && (
            <p className={styles.leftOut}>
              Not offered here, because it would then do anything without asking:{' '}
              {question.leftOut.join(', ')}.
            </p>
          )}
          {question.options.length > 0 && (
            <div className={styles.answers} data-many={question.options.length > 4 || undefined}>
              {question.options.map(({ key, label, detail, isCurrent }, index) => (
                <Button
                  key={key}
                  {...(isScreen ? { variant: 'normal' } : lookOf(index, label))}
                  pending={isGiven && given.key === key}
                  onClick={() => press(question.id, key)}
                >
                  {label}
                  {isCurrent && <span className={styles.current}>Now</span>}
                  {detail && <span className={styles.detail}>{detail}</span>}
                </Button>
              ))}
            </div>
          )}
        </>
      ) : (
        !problem && otherwise
      )}
      {problem && (
        <Notice
          kind="error"
          title={problem.message}
          action={
            <Button
              pending={query.isFetching}
              onClick={() => {
                answer.reset();
                interrupt.reset();
                void query.refetch();
              }}
            >
              Look again
            </Button>
          }
        />
      )}
      {(actions.length > 0 || isAsking) && (
        <div className={styles.actions}>
          {actions.map(({ key, label }) => (
            <Button
              key={key}
              icon={key === 'esc' ? X : undefined}
              variant={isScreen && key === 'esc' ? 'main' : 'normal'}
              pending={isGiven && given.key === key}
              onClick={() => question && press(question.id, key)}
            >
              {label}
            </Button>
          ))}
          {isAsking && (
            <Button
              variant="danger"
              icon={Square}
              pending={interrupt.isPending}
              onClick={() => {
                if (!question || isMeant()) interrupt.mutate({ params });
              }}
            >
              Stop
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The first answer is the usual one, and mostly it approves something. */
function lookOf(index: number, label: string) {
  if (index > 0) return { variant: 'normal' } as const;
  return /^(yes|allow|approve)\b/i.test(label)
    ? ({ variant: 'approve', icon: Check } as const)
    : ({ variant: 'normal' } as const);
}
