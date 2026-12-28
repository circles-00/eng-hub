import { Link, useParams } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import {
  ConfirmDialog,
  EmptyState,
  List,
  ListRow,
  PageHeader,
  Panel,
  Select,
  StatusMark,
} from '../../src';
import { statuses, type Ticket } from '../data';
import styles from '../gallery.module.css';
import { useSample } from '../state';
import { useWorkspace } from '../use-workspace';
import { TimerButton } from './tickets';

const marks = {
  blocker: <StatusMark kind="failure">Blocker</StatusMark>,
  waiting: <StatusMark kind="idle">Waiting on</StatusMark>,
  risk: <StatusMark kind="note">Risk</StatusMark>,
};

const statusOptions = statuses.map((status) => ({ value: status, label: status }));

export function TicketPage() {
  const { id, tickets } = useWorkspace();
  const { ticket: ticketId } = useParams({ strict: false });
  const ticket = tickets.find((candidate) => candidate.id === ticketId);
  const back = {
    label: 'Back to tickets',
    link: <Link to="/$workspace/tickets" params={{ workspace: id }} />,
  };

  if (!ticket) {
    return (
      <>
        <PageHeader title="Ticket not found" back={back} />
        <Panel flush>
          <EmptyState title="This ticket does not exist in this workspace" />
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={ticket.title}
        detail={
          <>
            <code>{ticket.id}</code> in {ticket.project}
          </>
        }
        back={back}
      >
        <TimerButton ticket={ticket.id} main />
      </PageHeader>
      <div className={styles.ticket}>
        <div className={styles.column}>
          <Panel title="Blockers and waiting" flush>
            {ticket.open.length === 0 ? (
              <EmptyState title="Nothing holds this up" />
            ) : (
              <List label="Blockers and waiting">
                {ticket.open.map(({ kind, text, detail }) => (
                  <ListRow key={text} mark={marks[kind]} title={text} detail={detail} />
                ))}
              </List>
            )}
          </Panel>
          <Panel title="Description">
            {ticket.description.map((paragraph) => (
              <p key={paragraph} className={styles.prose}>
                {paragraph}
              </p>
            ))}
          </Panel>
        </div>
        <Panel title="Details">
          <Status ticket={ticket} />
          <dl className={styles.facts}>
            <dt>Tracked</dt>
            <dd>{ticket.tracked}</dd>
            <dt>Project</dt>
            <dd>{ticket.project}</dd>
          </dl>
        </Panel>
      </div>
    </>
  );
}

function Status({ ticket }: { ticket: Ticket }) {
  const { jira } = useWorkspace();
  const { statuses: moved, moveTicket } = useSample();
  const [target, setTarget] = useState<string>();
  const current = moved[ticket.id] ?? ticket.status;

  return (
    <>
      <Select label="Status" options={statusOptions} value={current} onChange={setTarget} />
      <ConfirmDialog
        title={`Move ${ticket.id} to ${target}?`}
        open={target !== undefined}
        onOpenChange={() => setTarget(undefined)}
        confirm={{ label: `Move to ${target}`, icon: ArrowRight }}
        onConfirm={() => {
          if (target) moveTicket(ticket.id, target);
          setTarget(undefined);
        }}
      >
        <p>
          This changes the ticket from {current} to {target} in Jira, on {jira}. Everyone who
          watches it is told. You can move it back.
        </p>
      </ConfirmDialog>
    </>
  );
}
