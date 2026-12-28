import type { Agent, ConversationItem } from '@eng/contracts';
import { Button, EmptyState, ListPlaceholder } from '@eng/ui';
import {
  ArrowDown,
  Check,
  ChevronRight,
  Circle,
  CircleDot,
  LoaderCircle,
  SquareTerminal,
  X,
} from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '../review/markdown';
import styles from './conversation.module.css';
import { countLines, StepChanges } from './step-changes';
import type { Conversation } from './use-conversation';

interface ConversationViewProps {
  agent: Agent;
  conversation: Conversation & { askOlder: () => void };
  /** What was just sent, until the conversation has it. */
  sending: string | undefined;
  onShowTerminal: () => void;
}

/** This close to the end, the view stays at the end. */
const nearEnd = 80;

/** What was said and done, the same for every tool. */
export function ConversationView(props: ConversationViewProps) {
  const { agent, conversation, sending, onShowTerminal } = props;
  const { items, start, unreadable, isLive, askOlder } = conversation;
  const box = useRef<HTMLElement>(null);
  const isAtEnd = useRef(true);
  const [isAway, setAway] = useState(false);
  const isRunning = agent.state !== 'stopped';

  // What came before is put above, and what is being read stays where it is.
  const above = useRef({ start, height: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: everything that is drawn can move the end.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (start < above.current.start) {
      element.scrollTop += element.scrollHeight - above.current.height;
    } else if (isAtEnd.current) element.scrollTop = element.scrollHeight;
    above.current = { start, height: element.scrollHeight };
  }, [items, start, sending, agent.state]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // The question or the keyboard takes some of its height.
    const observer = new ResizeObserver(() => {
      if (isAtEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const element = box.current;
    if (!element) return;
    isAtEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < nearEnd;
    setAway(!isAtEnd.current);
  }

  function goToEnd() {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }

  const showTerminal = isRunning && (
    <Button icon={SquareTerminal} onClick={onShowTerminal}>
      Show terminal
    </Button>
  );
  return (
    <div className={styles.frame} data-old={(!isLive && items !== undefined) || undefined}>
      <section
        ref={box}
        className={styles.scroller}
        aria-label="Conversation"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
        tabIndex={0}
        onScroll={onScroll}
      >
        {unreadable !== undefined ? (
          <EmptyState title="This conversation can't be shown here" action={showTerminal}>
            {unreadable}
          </EmptyState>
        ) : items === undefined ? (
          <ListPlaceholder label="Reading the conversation" rows={3} />
        ) : (
          <div className={styles.items}>
            {start > 0 && (
              <div className={styles.older}>
                <Button onClick={askOlder}>Show earlier messages</Button>
              </div>
            )}
            {items.length === 0 && !sending && (
              <EmptyState title="Nothing was said yet">
                {isRunning
                  ? 'What you and the agent say appears here.'
                  : 'It stopped before it began.'}
              </EmptyState>
            )}
            {items.map((item) => (
              <Item key={item.id} item={item} />
            ))}
            {sending !== undefined && (
              <div className={styles.prompt} data-sending>
                {sending}
              </div>
            )}
            {agent.state === 'working' && (
              <p className={styles.working} role="status">
                <LoaderCircle size={16} aria-hidden />
                Working
              </p>
            )}
          </div>
        )}
      </section>
      {isAway && (
        <div className={styles.latest}>
          <Button icon={ArrowDown} onClick={goToEnd}>
            Latest
          </Button>
        </div>
      )}
    </div>
  );
}

const Item = memo(
  function Item({ item }: { item: ConversationItem }) {
    switch (item.kind) {
      case 'prompt':
        return (
          <section className={styles.prompt} aria-label="You">
            {item.text}
          </section>
        );
      case 'answer':
        return (
          <section className={styles.answer} aria-label="The agent">
            <Markdown>{item.text}</Markdown>
          </section>
        );
      case 'step':
        return <Step step={item} />;
      case 'plan':
        return <Plan steps={item.steps} />;
      case 'note':
        return <p className={styles.note}>{item.text}</p>;
    }
  },
  // Each message from the hub makes all of them anew.
  (before, after) => JSON.stringify(before.item) === JSON.stringify(after.item),
);

const stepStates = {
  running: { icon: LoaderCircle, text: 'Under way' },
  done: { icon: Check, text: 'Done' },
  failed: { icon: X, text: 'Failed' },
};

/** One line that can be opened. What is in it is only drawn then. */
function Step({ step }: { step: ConversationItem & { kind: 'step' } }) {
  const [isOpen, setOpen] = useState(false);
  const { title, state, input, output, changes, cut } = step;
  const { icon: Icon, text } = stepStates[state];
  const { additions, deletions } = countLines(changes);
  return (
    <details
      className={styles.step}
      data-state={state}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight className={styles.arrow} size={16} aria-hidden />
        <Icon className={styles.state} size={16} aria-label={text} />
        <span className={styles.title}>{title}</span>
        {changes.length > 0 && additions + deletions > 0 && (
          <span className={styles.lines}>
            +{additions} −{deletions}
          </span>
        )}
      </summary>
      {isOpen && (
        <div className={styles.inside}>
          {input && <Text label="Given" text={input} />}
          {changes.length > 0 && <StepChanges step={step} />}
          {output && <Text label="Result" text={output} />}
          {!input && !output && changes.length === 0 && (
            <p className={styles.note}>
              {state === 'running' ? 'Nothing to show yet.' : 'Nothing to show.'}
            </p>
          )}
          {cut && (
            <p className={styles.note}>
              This is too long to show all of it. The terminal has the rest.
            </p>
          )}
        </div>
      )}
    </details>
  );
}

function Text({ label, text }: { label: string; text: string }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
    <section className={styles.text} aria-label={label} tabIndex={0}>
      {text}
    </section>
  );
}

const planStates = {
  open: { icon: Circle, text: 'To do' },
  now: { icon: CircleDot, text: 'Under way' },
  done: { icon: Check, text: 'Done' },
};

function Plan({ steps }: Pick<ConversationItem & { kind: 'plan' }, 'steps'>) {
  return (
    <section className={styles.plan} aria-label="Plan">
      <h2>
        Plan, {steps.filter(({ state }) => state === 'done').length} of {steps.length} done
      </h2>
      <ul>
        {steps.map(({ text, state }, index) => {
          const { icon: Icon, text: about } = planStates[state];
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: two steps can have the same words.
            <li key={index} data-state={state}>
              <Icon size={16} aria-label={about} />
              {text}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
