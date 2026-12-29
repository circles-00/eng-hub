import type { Agent, ConversationItem } from '@eng/contracts';
import { Button, Dialog, EmptyState, Placeholder, PlaceholderBar } from '@eng/ui';
import {
  ArrowDown,
  Check,
  ChevronRight,
  Circle,
  CircleDot,
  Image as ImageIcon,
  LoaderCircle,
  Paperclip,
  RotateCw,
  SquareTerminal,
  X,
} from 'lucide-react';
import { Fragment, memo, type ReactNode, useEffect, useState } from 'react';
import { Markdown } from '../review/markdown';
import { isImagePath, parsePromptSegments, previewOf } from './attached-images';
import type { SentPrompt } from './composer';
import styles from './conversation.module.css';
import { countLines, StepDiff } from './step-diff';
import type { Conversation } from './use-conversation';
import { useOpened } from './use-opened';
import { useReadingPlace } from './use-reading-place';

interface ConversationViewProps {
  agent: Agent;
  conversation: Conversation & { askOlder: () => void; tryAgain: () => void };
  /** What was just sent, until the conversation has it. */
  sending: SentPrompt | undefined;
  onShowTerminal: () => void;
}

/** After this long without a word from the hub, something is wrong. */
const slowMs = 10_000;

/** What was said and done, the same for every tool. */
export function ConversationView(props: ConversationViewProps) {
  const { agent, conversation, sending, onShowTerminal } = props;
  const { items, start, unreadable, isLive, askOlder } = conversation;
  const reading = useReadingPlace(agent.id, items, isLive);
  const isRunning = agent.state !== 'stopped';

  const showTerminal = isRunning && (
    <Button icon={SquareTerminal} onClick={onShowTerminal}>
      Show terminal
    </Button>
  );
  return (
    <div className={styles.frame}>
      <section
        ref={reading.box}
        className={styles.scroller}
        aria-label="Conversation"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
        tabIndex={0}
        {...reading.handlers}
      >
        {start > 0 && (
          <div className={styles.older}>
            <Button onClick={askOlder}>Show earlier messages</Button>
          </div>
        )}
        {unreadable !== undefined ? (
          <EmptyState title="This conversation can't be shown here" action={showTerminal}>
            {unreadable}
          </EmptyState>
        ) : items === undefined ? (
          <Unread agent={agent} conversation={conversation} />
        ) : (
          <div ref={reading.list} className={styles.items}>
            {items.length === 0 && !sending && agent.state !== 'working' && (
              <EmptyState title="Nothing was said yet">
                {isRunning
                  ? 'What you and the agent say appears here.'
                  : 'It stopped before it began.'}
              </EmptyState>
            )}
            {items.map((item) => (
              <Item key={item.id} item={item} part={`${agent.id}/${item.id}`} />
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
      {reading.isAway && (
        <div className={styles.latest}>
          <Button icon={ArrowDown} onClick={reading.goToEnd}>
            Jump to latest
          </Button>
        </div>
      )}
    </div>
  );
}

/** Until the conversation is there. */
function Unread({ agent, conversation }: Pick<ConversationViewProps, 'agent' | 'conversation'>) {
  const { isAway, tryAgain } = conversation;
  const [tries, setTries] = useState(0);
  const [slowTry, setSlowTry] = useState<number>();
  useEffect(() => {
    const timer = setTimeout(() => setSlowTry(tries), slowMs);
    return () => clearTimeout(timer);
  }, [tries]);
  const isSilent = isAway || (agent.state === 'offline' && tries === 0);
  if (!isSilent && slowTry !== tries) return <ConversationPlaceholder />;
  return (
    <div role="alert">
      <EmptyState
        title="The conversation can't be read now"
        action={
          <Button
            icon={RotateCw}
            onClick={() => {
              setTries(tries + 1);
              tryAgain();
            }}
          >
            Try again
          </Button>
        }
      >
        {isSilent
          ? `${agent.device} does not answer. It may be asleep or off the network.`
          : `${agent.device} takes long to send it. It may be asleep or have a slow connection.`}{' '}
        Nothing is lost, and it shows here by itself once it arrives.
      </EmptyState>
    </div>
  );
}

/** In the shape of what comes: a message, the answer to it, and steps. */
export function ConversationPlaceholder() {
  return (
    <Placeholder label="Reading the conversation">
      <div className={styles.items}>
        {placeholderAnswers.map((lines) => (
          <Fragment key={lines.join()}>
            <div className={styles.prompt}>
              <PlaceholderBar width="38%" />
            </div>
            <div>
              {lines.map((width) => (
                <div key={width}>
                  <PlaceholderBar width={width} />
                </div>
              ))}
            </div>
            <div className={styles.head}>
              <PlaceholderBar width={16} />
              <PlaceholderBar width="24%" />
            </div>
          </Fragment>
        ))}
      </div>
    </Placeholder>
  );
}

const placeholderAnswers = [
  ['92%', '97%', '61%'],
  ['88%', '95%', '90%', '34%'],
];

/** Renders a list of conversation items, shared by the main agent view and subagent transcripts. */
export function ConversationItems({
  items,
  prefix,
}: {
  items: readonly ConversationItem[];
  prefix: string;
}) {
  return (
    <div className={styles.items}>
      {items.map((item) => (
        <Item key={item.id} item={item} part={`${prefix}/${item.id}`} />
      ))}
    </div>
  );
}

const Item = memo(
  function Item({ item, part }: { item: ConversationItem; part: string }) {
    switch (item.kind) {
      case 'prompt':
        return <PromptBubble text={item.text} />;
      case 'answer':
        return (
          <section aria-label="The agent">
            <Markdown wide>{item.text}</Markdown>
          </section>
        );
      case 'step':
        return <Step step={item} part={part} />;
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

/** User prompt bubble, rendering any attached images inline with the text and clickable to view. */
function PromptBubble({ text }: { text: string }) {
  const { segments, attachments } = parsePromptSegments(text);
  const [viewing, setViewing] = useState<{ label: string; src: string }>();
  return (
    <section className={styles.prompt} aria-label="You">
      {segments.length > 0 && (
        <div className={styles.promptText}>
          {segments.map((segment, index) => {
            if (segment.kind === 'text') {
              // biome-ignore lint/suspicious/noArrayIndexKey: ordered prompt text segments.
              return <Fragment key={index}>{segment.value}</Fragment>;
            }
            const src = previewOf(segment.path);
            return src ? (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: ordered inline image tokens.
                key={index}
                type="button"
                className={styles.inlineImage}
                onClick={() => setViewing({ label: segment.label, src })}
              >
                <img src={src} alt={segment.label} className={styles.inlineThumb} />
                <span>{segment.label}</span>
              </button>
            ) : (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: ordered inline image tokens.
                key={index}
                className={styles.inlineImageStatic}
                title={segment.path}
              >
                <ImageIcon size={14} aria-hidden="true" />
                <span>{segment.label}</span>
              </span>
            );
          })}
        </div>
      )}
      {attachments.length > 0 && (
        <ul className={styles.attachments} aria-label="Attached files">
          {attachments.map((path) => {
            const name = path.split('/').at(-1) ?? path;
            const image = isImagePath(path);
            const src = image ? previewOf(path) : undefined;
            if (image && src) {
              return (
                <li key={path}>
                  <button
                    type="button"
                    className={styles.attachmentButton}
                    onClick={() => setViewing({ label: name, src })}
                  >
                    <img src={src} alt={name} className={styles.attachmentThumb} />
                    <span>{name}</span>
                  </button>
                </li>
              );
            }
            return (
              <li key={path} className={styles.attachmentStatic}>
                {image ? (
                  <ImageIcon size={16} aria-hidden="true" />
                ) : (
                  <Paperclip size={16} aria-hidden="true" />
                )}
                <span>{name}</span>
              </li>
            );
          })}
        </ul>
      )}
      {viewing && (
        <Dialog title={viewing.label} size="full" open onOpenChange={() => setViewing(undefined)}>
          <img src={viewing.src} alt={viewing.label} className={styles.lightboxImage} />
        </Dialog>
      )}
    </section>
  );
}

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
function Step({ step, part }: { step: StepItem; part: string }) {
  const { state, changes } = step;
  if (changes.length === 0) {
    return <Details state={state} head={<StepHead step={step} />} step={step} part={part} />;
  }
  return (
    <section className={styles.change} data-state={state}>
      <div className={styles.head}>
        <StepHead step={step} />
      </div>
      <StepDiff changes={changes} part={part} />
      {(step.input || step.output || step.cut) && (
        <Details head="Command and result" step={step} part={part} />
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
  state?: StepItem['state'];
  head: ReactNode;
  step: StepItem;
  part: string;
}

/** What is in it is only drawn once it is open. */
function Details({ state, head, step, part }: DetailsProps) {
  const [isOpen, setOpen] = useOpened(part);
  const { input, output, cut } = step;
  return (
    <details
      className={styles.step}
      open={isOpen}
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
