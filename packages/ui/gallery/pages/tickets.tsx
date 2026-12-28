import { Link } from '@tanstack/react-router';
import { Play, Square } from 'lucide-react';
import { Button, List, ListRow, PageHeader, Panel } from '../../src';
import { statuses } from '../data';
import { useSample } from '../state';
import { useWorkspace } from '../use-workspace';

export function TicketsPage() {
  const { id, tickets } = useWorkspace();
  const sample = useSample();

  return (
    <>
      <PageHeader title="Tickets" />
      {statuses.map((status) => {
        const group = tickets.filter(
          (ticket) => (sample.statuses[ticket.id] ?? ticket.status) === status,
        );
        if (group.length === 0) return null;
        return (
          <Panel key={status} title={status} flush>
            <List label={status}>
              {group.map((ticket) => (
                <ListRow
                  key={ticket.id}
                  opener={
                    <Link
                      to="/$workspace/tickets/$ticket"
                      params={{ workspace: id, ticket: ticket.id }}
                    />
                  }
                  title={ticket.title}
                  detail={
                    <>
                      <code>{ticket.id}</code> in {ticket.project}
                    </>
                  }
                  meta={ticket.tracked}
                  action={<TimerButton ticket={ticket.id} />}
                />
              ))}
            </List>
          </Panel>
        );
      })}
    </>
  );
}

export function TimerButton({ ticket, main = false }: { ticket: string; main?: boolean }) {
  const { timer, startTimer, stopTimer } = useSample();
  const variant = main ? 'main' : 'normal';
  return timer?.ticket === ticket ? (
    <Button variant={variant} icon={Square} onClick={stopTimer}>
      Stop timer
    </Button>
  ) : (
    <Button variant={variant} icon={Play} onClick={() => startTimer(ticket)}>
      Start timer
    </Button>
  );
}
