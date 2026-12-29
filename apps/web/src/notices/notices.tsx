import { answerQuestionRoute, type Notice, type Workspace } from '@eng/contracts';
import { Button, IconButton } from '@eng/ui';
import { useRouter } from '@tanstack/react-router';
import { CircleCheck, CircleHelp, OctagonAlert, X } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useMeantPresses } from '../agents/use-meant-presses';
import { usePhone } from '../agents/use-phone';
import { useHubMutation } from '../hub/queries';
import { needsAnswer, textOf } from './notice-list';
import styles from './notices.module.css';
import { useNotices } from './use-notices';

const shownMs = 8_000;
const icons = {
  agent_needs_you: CircleHelp,
  agent_finished: CircleCheck,
  agent_failed: OctagonAlert,
  review_finished: CircleCheck,
};

/** The newest notices, on top of the page. Older ones wait until there is room for them. */
export function Notices({ workspaces }: { workspaces: readonly Workspace[] }) {
  const router = useRouter();
  const { notices, remove } = useNotices();
  const shown = notices.slice(0, usePhone() ? 1 : 3);
  const waiting = notices.length - shown.length;
  const stack = useRef<HTMLElement>(null);

  useLayoutEffect(() => placeBelowHeader(stack.current));
  useEffect(() => router.subscribe('onRendered', () => placeBelowHeader(stack.current)), [router]);

  return (
    <section ref={stack} className={styles.stack} aria-label="Notices" aria-live="polite">
      {shown.map((notice) => (
        <NoticeCard
          key={notice.id}
          notice={notice}
          place={workspaces.find(({ id }) => id === notice.workspaceId)?.name}
          onGone={() => remove(notice.id)}
        />
      ))}
      {waiting > 0 && <p className={styles.waiting}>{waiting} more</p>}
    </section>
  );
}

/** The header has the main button on most pages. */
function placeBelowHeader(stack: HTMLElement | null) {
  const header = document.querySelector('main header')?.getBoundingClientRect();
  const bottom = Math.min((header?.bottom ?? 0) + scrollY, innerHeight * 0.4);
  if (stack) stack.style.top = `${Math.max(bottom, 60) + 8}px`;
}

interface NoticeCardProps {
  notice: Notice;
  /** Its workspace. */
  place: string | undefined;
  onGone: () => void;
}

function NoticeCard({ notice, place, onGone }: NoticeCardProps) {
  const { history } = useRouter();
  const { workspaceId, agentId, questionId, kind, title, url } = notice;
  const { text, isWhole } = textOf(notice);
  const answer = useHubMutation(answerQuestionRoute);
  const { watch, isMeant } = useMeantPresses(notice.id);
  const leaving = useLeaving(!needsAnswer(notice), onGone);
  const Icon = icons[kind];
  const answers = isWhole && !answer.isError && agentId && questionId ? notice.actions : undefined;

  function press(key: string) {
    if (!isMeant() || answer.isPending || !agentId || !questionId) return;
    answer.mutate(
      { params: { workspaceId, agentId }, body: { questionId, key } },
      { onSuccess: onGone },
    );
  }

  return (
    <article className={styles.card} data-kind={kind} {...watch} {...leaving}>
      <Icon size={16} aria-hidden />
      <div className={styles.text}>
        <h2>{title}</h2>
        <p>{place}</p>
        {text && <pre>{text}</pre>}
        {answer.error && (
          <p role="alert" className={styles.problem}>
            {answer.error.message}
          </p>
        )}
      </div>
      <IconButton label="Dismiss" icon={X} onClick={onGone} />
      <div className={styles.actions}>
        {answers?.map(({ action, title }) => {
          const key = action.replace(/^answer:/, '');
          return (
            <Button
              key={action}
              pending={answer.isPending && answer.variables.body.key === key}
              onClick={() => press(key)}
            >
              {title}
            </Button>
          );
        })}
        <Button
          onClick={() => {
            onGone();
            history.push(url);
          }}
        >
          Open
        </Button>
      </div>
    </article>
  );
}

/** Lets it go after a while, but not while the user is at it or does not see the page. */
function useLeaving(goes: boolean, onGone: () => void) {
  const [isHeld, setHeld] = useState(false);
  const [isSeen, setSeen] = useState(() => document.visibilityState === 'visible');
  const go = useEffectEvent(onGone);
  useEffect(() => {
    const look = () => setSeen(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  useEffect(() => {
    if (!goes || isHeld || !isSeen) return;
    const timer = setTimeout(go, shownMs);
    return () => clearTimeout(timer);
  }, [goes, isHeld, isSeen]);
  return {
    onPointerEnter: () => setHeld(true),
    onPointerLeave: () => setHeld(false),
    onFocus: () => setHeld(true),
    onBlur: () => setHeld(false),
  };
}
