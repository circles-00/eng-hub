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
import { memo, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '../review/markdown';
import type { SentPrompt } from './composer';
import styles from './conversation.module.css';
import { countLines, StepDiff } from './step-diff';
import type { Conversation } from './use-conversation';

interface ConversationViewProps {
  agent: Agent;
  conversation: Conversation & { askOlder: () => void };
  /** What was just sent, until the conversation has it. */
  sending: SentPrompt | undefined;
  onShowTerminal: () => void;
}

/** This close to the end, the view stays at the end. */
const nearEnd = 80;

/** What was being read in each agent, for coming back to it. Not kept for one read to its end. */
const places = new Map<string, { item: string; offset: number }>();

/** What was said and done, the same for every tool. */
export function ConversationView(props: ConversationViewProps) {
  const { agent, conversation, sending, onShowTerminal } = props;
  const { items, start, unreadable, isLive, askOlder } = conversation;
  const box = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const returnTo = useRef(places.get(agent.id));
  const [isAway, setAway] = useState(false);
  const isRunning = agent.state !== 'stopped';

  // What came before is put above, and what is being read stays where it is.
  const above = useRef({ start, height: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: everything that is drawn can move the end.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const place = items && returnTo.current;
    const index = items?.findIndex(({ id }) => id === place?.item) ?? -1;
    // It can be further back than what comes at first.
    if (place && index < 0 && start > 0) askOlder();
    else if (items) returnTo.current = undefined;
    const child = list.current?.children[index + olderButton(start)];
    if (place && index >= 0 && child instanceof HTMLElement) {
      element.scrollTop = child.offsetTop - place.offset;
      isAtEnd.current = false;
    } else if (start < above.current.start) {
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
    if (isAtEnd.current || !items) {
      places.delete(agent.id);
      return;
    }
    const children = [...(list.current?.children ?? [])];
    const child = children.find(
      (each) =>
        each instanceof HTMLElement && each.offsetTop + each.offsetHeight > element.scrollTop,
    );
    const item = child && items[children.indexOf(child) - olderButton(start)];
    if (item && child instanceof HTMLElement) {
      places.set(agent.id, { item: item.id, offset: child.offsetTop - element.scrollTop });
    }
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
          <div ref={list} className={styles.items}>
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
              <div className={styles.prompt} data-sending={sending.said === null || undefined}>
                {sending.text}
              </div>
            )}
            {sending?.said && <Output text={sending.said} />}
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
            Jump to latest
          </Button>
        </div>
      )}
    </div>
  );
}

/** It is the first in the list while there is more to show. */
const olderButton = (start: number) => (start > 0 ? 1 : 0);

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
      case 'output':
        return <Output text={item.text} />;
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

/** What a command said, just as it wrote it. */
function Output({ text }: { text: string }) {
  return <Text label="What the command showed" text={text} />;
}

type StepItem = ConversationItem & { kind: 'step' };

/** A change shows what it changed. Any other step is one line that can be opened. */
function Step({ step }: { step: StepItem }) {
  const { state, changes } = step;
  if (changes.length === 0) {
    return (
      <Details className={styles.step} state={state} head={<StepHead step={step} />} step={step} />
    );
  }
  return (
    <section className={styles.change} data-state={state}>
      <div className={styles.head}>
        <StepHead step={step} />
      </div>
      <StepDiff changes={changes} />
      {(step.input || step.output || step.cut) && (
        <Details className={styles.step} head="Command and result" step={step} />
      )}
    </section>
  );
}

function StepHead({ step }: { step: StepItem }) {
  const { icon: Icon, text } = stepStates[step.state];
  const { additions, deletions } = countLines(step.changes);
  return (
    <>
      <Icon className={styles.state} size={16} aria-label={text} />
      <span className={styles.title}>{step.title}</span>
      {additions + deletions > 0 && (
        <span className={styles.lines}>
          +{additions} −{deletions}
        </span>
      )}
    </>
  );
}

interface DetailsProps {
  className: string | undefined;
  state?: StepItem['state'];
  head: ReactNode;
  step: StepItem;
}

/** What is in it is only drawn once it is open. */
function Details({ className, state, head, step }: DetailsProps) {
  const [isOpen, setOpen] = useState(false);
  const { input, output, cut } = step;
  return (
    <details
      className={className}
      data-state={state}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight className={styles.arrow} size={16} aria-hidden />
        {head}
      </summary>
      {isOpen && (
        <div className={styles.inside}>
          {input && <Text label="Given" text={input} />}
          {output && <Text label="Result" text={output} />}
          {!input && !output && (
            <p className={styles.note}>
              {step.state === 'running' ? 'Nothing to show yet.' : 'Nothing to show.'}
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
