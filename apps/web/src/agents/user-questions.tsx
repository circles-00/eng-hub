import {
  answerUserQuestionRoute,
  dismissUserQuestionRoute,
  listUserQuestionsRoute,
  type UserQuestion,
} from '@eng/contracts';
import { Button, List, ListRow, Notice, Panel, StatusMark, TextArea } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, Send, X } from 'lucide-react';
import { useState } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useDraft } from '../shared/use-draft';
import { Asked } from './agent-question';
import styles from './agent-question.module.css';
import { useMeantPresses } from './use-meant-presses';

/** One ends by itself after a day, which nothing tells. */
const askEveryMs = 60_000;

/** What was asked through the hub's tools and waits for an answer. `useLive` keeps it up to date. */
export const useUserQuestions = (workspaceId: string, isOn = true) =>
  useQuery({
    ...hubQuery(listUserQuestionsRoute, { params: { workspaceId } }),
    enabled: isOn,
    refetchInterval: askEveryMs,
  });

interface UserQuestionsProps {
  workspaceId: string;
  questions: readonly UserQuestion[];
  /** False in an archived workspace. */
  canAnswer: boolean;
}

export function UserQuestionsPanel({ workspaceId, questions, canAnswer }: UserQuestionsProps) {
  return (
    <Panel title="Questions for you" flush>
      <List label="Questions for you">
        {questions.map((question) => {
          const { id, askedBy, agentId, askedAt } = question;
          return (
            <ListRow
              key={id}
              mark={<StatusMark kind="attention">Asks you</StatusMark>}
              title={askedBy}
              {...(agentId && {
                opener: (
                  <Link
                    to="/w/$workspaceId/agents/$agentId"
                    params={{ workspaceId, agentId }}
                    aria-label={`Open ${askedBy}`}
                  />
                ),
              })}
              meta={<time dateTime={askedAt}>{formatAgo(askedAt)}</time>}
            >
              <UserQuestionBox
                workspaceId={workspaceId}
                question={question}
                canAnswer={canAnswer}
              />
            </ListRow>
          );
        })}
      </List>
    </Panel>
  );
}

interface UserQuestionBoxProps extends Omit<UserQuestionsProps, 'questions'> {
  question: UserQuestion;
}

/** Its words are those of a model, so they show as plain text and nothing in them can be pressed. */
export function UserQuestionBox({ workspaceId, question, canAnswer }: UserQuestionBoxProps) {
  const { id, askedBy, text, choices, isWaitedFor } = question;
  const params = { workspaceId, userQuestionId: id };
  const draft = useDraft(`question.${id}`, '');
  const [writes, setWrites] = useState(choices.length === 0 || draft.isChanged);
  const [isMissing, setMissing] = useState(false);
  const answer = useHubMutation(answerUserQuestionRoute, draft.discard);
  const dismiss = useHubMutation(dismissUserQuestionRoute, draft.discard);
  const { watch, isMeant } = useMeantPresses(id);
  const isBusy = answer.isPending || dismiss.isPending;
  const given = answer.isPending ? answer.variables.body.answer : undefined;
  const problem = answer.error ?? dismiss.error;

  function send(wanted: string) {
    if (!isMeant() || isBusy) return;
    dismiss.reset();
    answer.mutate({ params, body: { answer: wanted } });
  }

  return (
    <div className={styles.question} {...watch}>
      <Asked label={`What ${askedBy} asks`} text={text} />
      {!isWaitedFor && (
        <p className={styles.leftOut}>
          {askedBy} does not wait for it now. Your answer is kept for a week, for when it asks for
          it.
        </p>
      )}
      {canAnswer && choices.length > 0 && (
        <div className={styles.answers}>
          {choices.map((choice) => (
            <Button key={choice} pending={given === choice} onClick={() => send(choice)}>
              {choice}
            </Button>
          ))}
        </div>
      )}
      {canAnswer && writes && (
        <TextArea
          label="Your answer"
          hint={`It goes to ${askedBy} and is saved here, so leave out passwords and tokens.`}
          error={isMissing && draft.text.trim() === '' ? 'Write an answer.' : undefined}
          rows={2}
          maxLength={10_000}
          value={draft.text}
          onChange={(event) => draft.change(event.target.value)}
        />
      )}
      {problem && <Notice kind="error" title={problem.message} />}
      {canAnswer && (
        <div className={styles.actions}>
          {writes ? (
            <Button
              icon={Send}
              pending={given !== undefined && !choices.includes(given)}
              onClick={() => {
                const words = draft.text.trim();
                setMissing(words === '');
                if (words !== '') send(words);
              }}
            >
              Send answer
            </Button>
          ) : (
            <Button variant="quiet" icon={Pencil} onClick={() => setWrites(true)}>
              Other answer
            </Button>
          )}
          <Button
            variant="danger"
            icon={X}
            pending={dismiss.isPending}
            onClick={() => {
              if (!isMeant() || isBusy) return;
              answer.reset();
              dismiss.mutate({ params });
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
