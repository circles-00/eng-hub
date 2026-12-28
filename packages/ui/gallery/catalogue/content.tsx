import {
  Badge,
  Button,
  Command,
  EmptyState,
  List,
  ListPlaceholder,
  ListRow,
  Notice,
  Panel,
  StatusMark,
  workspaceColours,
} from '../../src';
import styles from '../gallery.module.css';

export function Lists() {
  return (
    <>
      <Panel title="Rows" flush>
        <List label="Rows">
          <ListRow
            opener={<a href="#open" />}
            mark={<StatusMark kind="failure">Checks failed</StatusMark>}
            title="Move every price on the product, cart and confirmation pages to the new currency formatter, and keep the old one until all markets have switched"
            detail="Maximilian Oberhauser-Lindenthal, 1 day ago. Asked: team Checkout and Subscriptions"
            meta="+12,840 −9,117"
          />
          <ListRow
            opener={<a href="#selected" />}
            current
            mark={<StatusMark kind="success">Checks passed</StatusMark>}
            title="The selected row"
            detail="Ana Petrova, 3 h ago"
            meta="+412 −96"
          />
          <ListRow title="A row that opens nothing" meta="0 min" action={<Button>Start</Button>} />
        </List>
      </Panel>
      <Panel title="Loading" flush>
        <ListPlaceholder label="Loading changes" rows={3} />
      </Panel>
      <Panel title="Empty" flush>
        <EmptyState
          title="Nothing is waiting for your review"
          action={<Button>Show all open</Button>}
        >
          New ones appear here by themselves.
        </EmptyState>
      </Panel>
    </>
  );
}

export function Messages() {
  return (
    <>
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
        action={<Button>Show them</Button>}
      />
      <Panel title="Waits for you">
        <div className={styles.row}>
          <StatusMark kind="attention">Needs you</StatusMark>
          <StatusMark kind="failure">Critical</StatusMark>
        </div>
      </Panel>
      <Panel title="Only tells you">
        <div className={styles.summary}>
          <StatusMark kind="progress">Working</StatusMark>
          <StatusMark kind="success">Done</StatusMark>
          <StatusMark kind="suggestion">Not blocking</StatusMark>
          <StatusMark kind="note">Nit</StatusMark>
          <StatusMark kind="idle">Idle</StatusMark>
          <StatusMark kind="off">Offline</StatusMark>
        </div>
        <Command label="the sign-in command">claude auth login</Command>
        <div className={styles.row}>
          <Badge>AI</Badge>
          <Badge>New</Badge>
          <Badge>Outdated</Badge>
        </div>
      </Panel>
    </>
  );
}

export function Colours() {
  return (
    <>
      <Panel title="Type">
        <p className={styles.t24}>Page title</p>
        <p className={styles.t18}>Section title</p>
        <p>
          Text for reading, with a file such as <code>src/refunds/retry.ts</code> and the ticket{' '}
          <code>SHOP-412</code>.
        </p>
        <p className={styles.t13}>The smallest, for times. Никола, Łukasz, Zoë.</p>
      </Panel>
      <Panel title="Workspaces">
        {workspaceColours.map((colour) => (
          <div key={colour} className={styles.shade} data-workspace-colour={colour}>
            <span>{colour}</span>
            <span>Main button</span>
            <span>Selected</span>
          </div>
        ))}
      </Panel>
    </>
  );
}
