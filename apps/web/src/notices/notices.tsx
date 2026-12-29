import { answerQuestionRoute, type Notice, type Workspace } from '@eng/contracts';
import { Button, IconButton } from '@eng/ui';
import { useMatches, useRouter } from '@tanstack/react-router';
import { CircleCheck, CircleHelp, OctagonAlert, X } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useMeantPresses } from '../agents/use-meant-presses';
import { usePhone } from '../agents/use-phone';
import { useHubMutation } from '../hub/queries';
import { belowHeader, findFreePlace } from './free-place';
import { needsAnswer, textOf } from './notice-list';
import styles from './notices.module.css';
import { useNotices } from './use-notices';

const shownMs = 8_000;
/** With more of them there is only the way to the question. */
const mostAnswers = 4;
const mostShown = 3;
const icons = {
  agent_needs_you: CircleHelp,
  agent_finished: CircleCheck,
  agent_failed: OctagonAlert,
  review_finished: CircleCheck,
};

/** The newest notices, on top of the page. Older ones wait until there is room for them. */
export function Notices({ workspaces }: { workspaces: readonly Workspace[] }) {
  const router = useRouter();
  const { notices: all, remove } = useNotices();
  const workspaceOf = ({ workspaceId }: Notice) => workspaces.find(({ id }) => id === workspaceId);
  const notices = all.filter((notice) => !workspaceOf(notice)?.archived);
  const [most, setMost] = useState(mostShown);
  const shown = notices.slice(0, usePhone() ? 1 : most);
  const waiting = notices.length - shown.length;
  const stack = useRef<HTMLElement>(null);
  const [layout, setLayout] = useState('');
  // One slides under the pointer when another one goes, so all of them have to be still.
  const { watch, isMeant } = useMeantPresses(`${shown.map(({ id }) => id)} ${layout}`);

  const isFixedPage = useMatches({
    select: (matches) => matches.at(-1)?.staticData.space === 'screen',
  });
  function place(stack: HTMLElement) {
    const page = document.querySelector('main');
    // Then all of a page that scrolls can be moved out from under them, however short it is.
    const room = isFixedPage || shown.length === 0 ? '' : `${innerHeight + stack.offsetHeight}px`;
    if (page) page.style.minHeight = room;
    const top = isFixedPage ? findFreePlace(stack) : belowHeader();
    if (top === undefined && shown.length > 1) setMost(shown.length - 1);
    stack.style.top = `${top ?? belowHeader()}px`;
  }

  const look = useEffectEvent(() => {
    if (stack.current) place(stack.current);
    setLayout(layoutOf(stack.current));
  });
  useLayoutEffect(() => look());
  useEffect(() => {
    const onChange = () => look();
    const resized = new ResizeObserver(onChange);
    if (stack.current) resized.observe(stack.current);
    window.addEventListener('resize', onChange);
    const stop = router.subscribe('onRendered', () => {
      setMost(mostShown);
      onChange();
    });
    return () => {
      resized.disconnect();
      window.removeEventListener('resize', onChange);
      stop();
    };
  }, [router]);
  const isShown = shown.length > 0;
  useEffect(() => {
    const page = document.querySelector('main');
    if (!isShown || !page) return;
    // Its buttons can come later than the notice.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        look();
      }, 300);
    });
    changed.observe(page, { childList: true, subtree: true });
    return () => {
      changed.disconnect();
      clearTimeout(timer);
    };
  }, [isShown]);

  return (
    <section
      ref={stack}
      className={styles.stack}
      aria-label="Notices"
      aria-live="polite"
      {...watch}
    >
      {shown.map((notice) => (
        <NoticeCard
          key={notice.id}
          notice={notice}
          place={workspaceOf(notice)?.name}
          isMeant={() => isMeant() && layoutOf(stack.current) === layout}
          onGone={() => remove(notice.id)}
        />
      ))}
      {waiting > 0 && <p className={styles.waiting}>{waiting} more</p>}
    </section>
  );
}

/** Where each button is. */
const layoutOf = (stack: HTMLElement | null) =>
  [...(stack?.querySelectorAll('button') ?? [])]
    .map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return [button.textContent, ...[x, y, width, height].map(Math.round)].join();
    })
    .join(' ');

interface NoticeCardProps {
  notice: Notice;
  /** Its workspace. */
  place: string | undefined;
  /** Whether the press was meant for what is there now. */
  isMeant: () => boolean;
  onGone: () => void;
}

function NoticeCard({ notice, place, isMeant, onGone }: NoticeCardProps) {
  const { history } = useRouter();
  const { workspaceId, agentId, questionId, kind, title, url } = notice;
  const { text, isWhole } = textOf(notice);
  const answer = useHubMutation(answerQuestionRoute);
  const leaving = useLeaving(!needsAnswer(notice), onGone);
  const Icon = icons[kind];
  const actions = notice.actions ?? [];
  const canAnswer = isWhole && actions.length <= mostAnswers && agentId && questionId;
  const answers = canAnswer && !answer.isError ? actions : [];

  function press(key: string) {
    if (!isMeant() || answer.isPending || !agentId || !questionId) return;
    answer.mutate(
      { params: { workspaceId, agentId }, body: { questionId, key } },
      { onSuccess: onGone },
    );
  }

  return (
    <article className={styles.card} data-kind={kind} {...leaving}>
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
        {answers.map(({ action, title }) => {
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
