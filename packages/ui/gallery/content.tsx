import { useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  List,
  ListPlaceholder,
  ListRow,
  Notice,
  StatusMark,
  Tabs,
  workspaceColours,
} from '../src';
import styles from './gallery.module.css';
import { Section } from './section';

const changes = {
  mine: (
    <List label="My changes">
      <ListRow
        opener={<a href="#1284">{null}</a>}
        mark={<StatusMark kind="failure">Checks failed</StatusMark>}
        title="Move campaign deliverable revisions to the new approval flow without downtime, and keep the old columns until every client has been updated"
        detail="web #1284"
        meta="+12,840 −9,117"
      />
      <ListRow
        opener={<a href="#77">{null}</a>}
        current
        mark={<StatusMark kind="success">Checks passed</StatusMark>}
        title="Retry worklogs that Jira refused"
        detail="hub #77"
        meta="+84 −12"
      />
      <ListRow
        opener={<a href="#78">{null}</a>}
        mark={<StatusMark kind="progress">Checks running</StatusMark>}
        title="Read the timer from the server clock"
        detail="hub #78"
        meta="+9 −31"
      />
    </List>
  ),
  waiting: (
    <EmptyState
      title="No changes are waiting for your review"
      action={<Button>Check again</Button>}
    >
      New ones appear here by themselves.
    </EmptyState>
  ),
  others: <ListPlaceholder label="Loading changes" rows={3} />,
};

export function Foundations() {
  return (
    <Section title="Type and workspace colours">
      <div className={styles.types}>
        <p style={{ font: 'var(--strong) var(--type-26) var(--sans)' }}>0:42:07 on FS-12045</p>
        <p style={{ font: 'var(--strong) var(--type-20) var(--sans)' }}>Review of web #1284</p>
        <p>
          The default size for reading, with a file such as{' '}
          <code>src/revisions/approve.ts:118</code>
        </p>
        <p style={{ font: 'var(--regular) var(--type-small) var(--sans)' }}>
          Small, for details that support a line. Никола, Łukasz, Zoë.
        </p>
      </div>
      <div className={styles.workspaces}>
        {workspaceColours.map((colour) => (
          <div key={colour} className={styles.workspace} data-workspace-colour={colour}>
            {colour}
          </div>
        ))}
      </div>
    </Section>
  );
}

export function Messages() {
  return (
    <Section title="Notices, status and badges">
      <Notice
        kind="error"
        title="Couldn't post 2 of 6 comments"
        action={<Button>Post the other 2</Button>}
      >
        The 4 that were posted stay on GitHub. The other 2 are saved here.
      </Notice>
      <Notice kind="warning" title="work-laptop is offline">
        Its agents keep running. This page updates when it is back.
      </Notice>
      <Notice
        kind="info"
        title="3 new commits since you last looked"
        action={<Button>Show</Button>}
      />
      <div className={styles.row}>
        <StatusMark kind="attention">Needs you</StatusMark>
        <StatusMark kind="progress">Working</StatusMark>
        <StatusMark kind="success">Done</StatusMark>
        <StatusMark kind="idle">Idle</StatusMark>
        <StatusMark kind="off">Offline</StatusMark>
        <StatusMark kind="failure">Blocker</StatusMark>
        <StatusMark kind="note">Nit</StatusMark>
      </div>
      <div className={styles.row}>
        <Badge>AI</Badge>
        <Badge>Draft</Badge>
        <Badge>Outdated</Badge>
      </div>
    </Section>
  );
}

export function Lists() {
  const [tab, setTab] = useState<keyof typeof changes>('mine');

  return (
    <Section title="Tabs and lists">
      <Tabs
        label="Changes"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'mine', label: 'Mine', count: 3, content: changes.mine },
          { value: 'waiting', label: 'Awaiting my review', count: 0, content: changes.waiting },
          { value: 'others', label: 'Others', count: 12_480, content: changes.others },
        ]}
      />
    </Section>
  );
}
