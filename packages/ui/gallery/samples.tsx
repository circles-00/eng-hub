import { useState } from 'react';
import { Badge, Button, List, ListRow, StatusMark, TextArea } from '../src';
import styles from './gallery.module.css';
import { Section } from './section';

export function FindingSample() {
  const [open, setOpen] = useState(true);

  return (
    <Section title="Sample: a finding with its thread">
      <List label="Findings">
        <ListRow
          opener={<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} />}
          mark={<StatusMark kind="failure">Blocker</StatusMark>}
          title="Approving a revision twice pays the creator twice"
          meta={<code>approve.ts:118</code>}
        >
          {open && <FindingThread />}
        </ListRow>
        <ListRow
          opener={<button type="button" aria-expanded={false} />}
          mark={<StatusMark kind="attention">Suggestion</StatusMark>}
          title="The backfill reads all 1,204,318 revisions into memory"
          meta={<code>backfill.ts:42</code>}
        />
        <ListRow
          opener={<button type="button" aria-expanded={false} />}
          mark={<StatusMark kind="note">Nit</StatusMark>}
          title="This name says the opposite of what it holds"
          meta={<code>deliverable-revision-item.repository.ts:9</code>}
        />
      </List>
    </Section>
  );
}

function FindingThread() {
  return (
    <div className={styles.finding}>
      <div className={styles.remark}>
        <p className={styles.author}>
          Claude <Badge>AI</Badge> <span className={styles.time}>10:42</span>
        </p>
        <p>
          <code>approveRevision</code> checks the status before it opens the transaction. Two
          requests can both see <code>pending</code>, and both create a payout. Lock the row first,
          or make the payout unique per revision.
        </p>
      </div>
      <div className={styles.remark}>
        <p className={styles.author}>
          You <span className={styles.time}>10:44</span>
        </p>
        <p>Does the queue not already prevent this?</p>
      </div>
      <div className={styles.remark}>
        <p className={styles.author}>
          Claude <Badge>AI</Badge> <span className={styles.time}>10:44</span>
        </p>
        <p>
          No. The queue retries after 30 seconds without checking whether the first try finished, so
          it makes this more likely.
        </p>
      </div>
      <TextArea label="Ask about this finding" hideLabel placeholder="Ask about this finding" />
      <div className={styles.row}>
        <Button variant="main">Accept</Button>
        <Button>Edit</Button>
        <Button>Dismiss</Button>
      </div>
    </div>
  );
}

export function AgentSample() {
  return (
    <Section title="Sample: an agent that needs you">
      <List label="Agents">
        <ListRow
          opener={<a href="#agent-1">{null}</a>}
          mark={<StatusMark kind="attention">Needs you</StatusMark>}
          title="Move deliverable revisions to the new approval flow"
          detail="Wants to run bun run db:migrate"
          meta="4 min"
          action={<Button>Answer</Button>}
        />
        <ListRow
          opener={<a href="#agent-2">{null}</a>}
          mark={<StatusMark kind="progress">Working</StatusMark>}
          title="Retry worklogs that Jira refused"
          detail="work-laptop"
          meta="1 h 12 min"
        />
        <ListRow
          opener={<a href="#agent-3">{null}</a>}
          mark={<StatusMark kind="off">Offline</StatusMark>}
          title="Read the timer from the server clock"
          detail="attic-server"
          meta="3 days"
        />
      </List>
    </Section>
  );
}
