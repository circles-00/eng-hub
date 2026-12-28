import { type Agent, answerQuestionRoute, readQuestionRoute } from '@eng/contracts';
import { Button, ListPlaceholder, Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import styles from './agents.module.css';
import { useMeantPresses } from './use-meant-presses';

/** One can be answered elsewhere, and the next one comes without any other news. */
const lookEveryMs = 2_000;

interface AgentQuestionProps {
  workspaceId: string;
  agent: Agent;
  /** What to do when only the terminal can show what it asks. */
  otherwise: ReactNode;
}

/** What an agent asks, with its answers as buttons. */
export function AgentQuestion({ workspaceId, agent, otherwise }: AgentQuestionProps) {
  const params = { workspaceId, agentId: agent.id };
  const { queryKey, ...asking } = hubQuery(readQuestionRoute, { params });
  const query = useQuery({
    ...asking,
    queryKey: [...queryKey, agent.turn],
    refetchInterval: lookEveryMs,
  });
  const answer = useHubMutation(answerQuestionRoute);
  const question = query.data?.question;
  const { watch, isMeant } = useMeantPresses(question?.id);
  const given = answer.isError ? undefined : answer.variables?.body;
  const isGiven = given !== undefined && given.questionId === question?.id;

  if (query.isPending) return <ListPlaceholder label="Reading its question" rows={1} />;
  const problem = answer.error ?? query.error;

  function press(questionId: string, key: string) {
    if (!isMeant() || isGiven) return;
    answer.mutate({ params, body: { questionId, key } }, { onError: () => void query.refetch() });
  }

  return (
    <div className={styles.question}>
      {question ? (
        <>
          <section
            className={styles.asked}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
            tabIndex={0}
            aria-label="What it asks"
          >
            {question.text}
          </section>
          <div className={styles.answers} {...watch}>
            {question.options.map(({ key, label }, index) => (
              <Button
                key={key}
                {...lookOf(index, label)}
                pending={isGiven && given.key === key}
                onClick={() => press(question.id, key)}
              >
                {label}
              </Button>
            ))}
          </div>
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
                void query.refetch();
              }}
            >
              Look again
            </Button>
          }
        />
      )}
    </div>
  );
}

/** The first answer is the usual one, and mostly it approves something. */
function lookOf(index: number, label: string) {
  if (index > 0) return { variant: 'normal' } as const;
  return /^(yes|allow|approve)\b/i.test(label)
    ? ({ variant: 'approve', icon: Check } as const)
    : ({ variant: 'main' } as const);
}
