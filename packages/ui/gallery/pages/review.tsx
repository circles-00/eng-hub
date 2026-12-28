import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  Button,
  ButtonLink,
  EmptyState,
  IconButton,
  List,
  ListRow,
  PageHeader,
  Panel,
  StatusMark,
  Switch,
  TextArea,
} from '../../src';
import { type Change, diffs, type Finding, findings } from '../data';
import styles from '../gallery.module.css';
import { type Decision, useSample } from '../state';
import { useWorkspace } from '../use-workspace';

export function ReviewPage() {
  const { id, toReview, mine, others } = useWorkspace();
  const { change: changeId } = useParams({ strict: false });
  const change = [...toReview, ...mine, ...others].find((candidate) => candidate.id === changeId);
  const params = { workspace: id };
  const back = {
    label: 'Back to reviews',
    link: <Link to="/$workspace/reviews" params={params} />,
  };

  if (!change) {
    return (
      <>
        <PageHeader title="Change not found" back={back} />
        <Panel flush>
          <EmptyState title="Nothing is open at this address">
            It may have been merged or closed.
          </EmptyState>
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={change.title}
        detail={`${change.project} #${change.id} by ${change.author}, ${change.size}`}
        back={back}
      >
        <Position change={change} />
      </PageHeader>
      {change.id === '1284' ? (
        <Review change={change} />
      ) : (
        <Panel flush>
          <EmptyState
            title="Claude has not reviewed this yet"
            action={<Button variant="main">Start review</Button>}
          >
            It reads the change and its ticket, and lists what it finds. Nothing is posted.
          </EmptyState>
        </Panel>
      )}
    </>
  );
}

function Position({ change }: { change: Change }) {
  const { id, toReview } = useWorkspace();
  const navigate = useNavigate();
  const index = toReview.indexOf(change);
  if (index < 0) return null;

  function open(step: number) {
    const target = toReview[index + step];
    if (!target) return;
    navigate({ to: '/$workspace/reviews/$change', params: { workspace: id, change: target.id } });
  }

  return (
    <div className={styles.position}>
      <IconButton
        label="Previous change"
        icon={ChevronLeft}
        disabled={index === 0}
        onClick={() => open(-1)}
      />
      {index + 1} of {toReview.length}
      <IconButton
        label="Next change"
        icon={ChevronRight}
        disabled={index === toReview.length - 1}
        onClick={() => open(1)}
      />
    </div>
  );
}

function Review({ change }: { change: Change }) {
  const { id } = useWorkspace();
  const { decisions, decide } = useSample();
  const [file, setFile] = useState('src/refunds/retry.ts');
  const [openId, setOpenId] = useState<string | undefined>('twice');
  const [viewed, setViewed] = useState<Record<string, boolean>>({});
  const open = findings.find((finding) => finding.id === openId);
  const count = (decision: Decision | undefined) =>
    findings.filter((finding) => decisions[finding.id] === decision).length;

  function show(finding: Finding | undefined) {
    setOpenId(finding?.id);
    if (finding) setFile(finding.file);
  }

  function step(by: number) {
    const index = findings.findIndex((finding) => finding.id === openId);
    show(findings[(index + by + findings.length) % findings.length]);
  }

  function settle(finding: Finding, decision: Decision) {
    const undo = decisions[finding.id] === decision;
    decide(finding.id, undo ? undefined : decision);
    if (undo) return;
    const index = findings.indexOf(finding);
    const rest = [...findings.slice(index + 1), ...findings.slice(0, index)];
    show(rest.find((next) => !decisions[next.id]) ?? finding);
  }

  return (
    <>
      <div className={styles.review}>
        <div className={styles.column}>
          <Panel title="Summary">
            <div className={styles.summary}>
              <StatusMark kind="failure">1 Critical</StatusMark>
              <StatusMark kind="suggestion">2 Not blocking</StatusMark>
              <StatusMark kind="note">1 Nit</StatusMark>
            </div>
            <p>
              Meets 2 of 3 requirements of <code>SHOP-412</code>. Missing: never pay a customer
              twice.
            </p>
          </Panel>
          <Panel title="Files" flush>
            <List label="Files">
              {Object.keys(diffs).map((path) => {
                const undecided = findings.filter(
                  (finding) => finding.file === path && !decisions[finding.id],
                ).length;
                return (
                  <ListRow
                    key={path}
                    opener={
                      <button
                        type="button"
                        onClick={() => {
                          setFile(path);
                          setOpenId(findings.find((finding) => finding.file === path)?.id);
                        }}
                      />
                    }
                    current={path === file}
                    title={path.split('/').at(-1) ?? path}
                    meta={
                      viewed[path] ? 'Viewed' : undecided > 0 ? `${undecided} to decide` : undefined
                    }
                  />
                );
              })}
            </List>
          </Panel>
        </div>
        <Panel
          title={file.split('/').at(-1) ?? file}
          action={
            <Switch
              label="Viewed"
              checked={viewed[file] ?? false}
              onChange={(event) => setViewed({ ...viewed, [file]: event.target.checked })}
            />
          }
          flush
        >
          <table className={styles.diff}>
            <caption>Changes in {file}</caption>
            <tbody>
              {(diffs[file] ?? []).map((line) => {
                const finding = findings.find(
                  (candidate) =>
                    candidate.file === file && candidate.line === line.number && line.kind === '+',
                );
                return [
                  <tr key={`${line.kind}${line.number}`} data-kind={line.kind}>
                    <td className={styles.number}>{line.number}</td>
                    <td className={styles.sign}>{line.kind}</td>
                    <td className={styles.code}>{line.text}</td>
                  </tr>,
                  finding && (
                    <tr key={finding.id}>
                      <td colSpan={3} className={styles.inline}>
                        <InlineFinding
                          finding={finding}
                          decision={decisions[finding.id]}
                          open={finding === open}
                          onToggle={() => show(finding === open ? undefined : finding)}
                          onDecide={(decision) => settle(finding, decision)}
                        />
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </Panel>
        <div className={styles.side}>
          <Panel title="Thread">
            {open ? <Thread finding={open} /> : <p>Open a finding to talk about it.</p>}
          </Panel>
        </div>
      </div>
      <div className={styles.bar}>
        <IconButton label="Previous finding" icon={ArrowUp} onClick={() => step(-1)} />
        <IconButton label="Next finding" icon={ArrowDown} onClick={() => step(1)} />
        <p role="status">
          {count('accepted')} accepted, {count('dismissed')} dismissed, {count(undefined)} undecided
        </p>
        <ButtonLink
          variant="main"
          link={
            <Link
              to="/$workspace/reviews/$change/submit"
              params={{ workspace: id, change: change.id }}
            />
          }
        >
          Review and submit
        </ButtonLink>
      </div>
    </>
  );
}

const severities = { Critical: 'failure', 'Not blocking': 'suggestion', Nit: 'note' } as const;

interface InlineFindingProps {
  finding: Finding;
  decision: Decision | undefined;
  open: boolean;
  onToggle: () => void;
  onDecide: (decision: Decision) => void;
}

function InlineFinding({ finding, decision, open, onToggle, onDecide }: InlineFindingProps) {
  return (
    <div>
      <List label={`Finding on line ${finding.line}`}>
        <ListRow
          opener={<button type="button" aria-expanded={open} onClick={onToggle} />}
          mark={<StatusMark kind={severities[finding.severity]}>{finding.severity}</StatusMark>}
          title={finding.title}
          meta={
            decision && (
              <StatusMark kind={decision === 'accepted' ? 'success' : 'off'}>
                {decision === 'accepted' ? 'Accepted' : 'Dismissed'}
              </StatusMark>
            )
          }
        >
          {open && (
            <div className={styles.finding}>
              <p>{finding.explanation}</p>
              <div className={styles.row}>
                <Button variant="approve" icon={Check} onClick={() => onDecide('accepted')}>
                  {decision === 'accepted' ? 'Undo accept' : 'Accept'}
                </Button>
                <Button variant="danger" icon={X} onClick={() => onDecide('dismissed')}>
                  {decision === 'dismissed' ? 'Undo dismiss' : 'Dismiss'}
                </Button>
              </div>
              <div className={styles.thread}>
                <Thread finding={finding} />
              </div>
            </div>
          )}
        </ListRow>
      </List>
    </div>
  );
}

function Thread({ finding }: { finding: Finding }) {
  const messages = [
    { author: 'Claude' as const, time: '10:31', text: finding.title },
    ...finding.thread,
  ];
  return (
    <>
      <ol className={styles.messages}>
        {messages.map((message) => (
          <li key={message.text} data-author={message.author}>
            <p className={styles.author}>
              {message.author}
              {message.author === 'Claude' && <Badge>AI</Badge>}
              <time>{message.time}</time>
            </p>
            <p>{message.text}</p>
          </li>
        ))}
      </ol>
      <TextArea label="Ask about this finding" placeholder="Why is this a problem?" />
      <div>
        <Button>Ask Claude</Button>
      </div>
    </>
  );
}
