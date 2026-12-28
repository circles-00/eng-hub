import { type Agent, answerQuestionRoute, readQuestionRoute } from '@eng/contracts';
import { Button, ListPlaceholder, Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import styles from './agents.module.css';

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
  // Every question is a turn of its own.
  const query = useQuery({ ...asking, queryKey: [...queryKey, agent.turn] });
  const answer = useHubMutation(answerQuestionRoute);
  const question = query.data?.question;

  if (query.isPending) return <ListPlaceholder label="Reading its question" rows={1} />;
  const problem = answer.error ?? query.error;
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
          <div className={styles.answers}>
            {question.options.map(({ key, label }, index) => (
              <Button
                key={key}
                variant={index === 0 ? 'main' : 'normal'}
                pending={answer.isPending && answer.variables.body.key === key}
                disabled={answer.isPending && answer.variables.body.key !== key}
                onClick={() => answer.mutate({ params, body: { questionId: question.id, key } })}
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
