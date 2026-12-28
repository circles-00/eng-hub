import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ButtonLink, EmptyState, List, ListRow, PageHeader, Panel, StatusMark } from '../../src';
import styles from '../gallery.module.css';
import { useSample } from '../state';
import { useWorkspace } from '../use-workspace';

export function TodayPage() {
  const { id, agents, tickets, toReview } = useWorkspace();
  const { agents: changed } = useSample();
  const params = { workspace: id };
  const waiting = agents.filter((agent) => agent.asks && !changed[agent.id]);
  const open = tickets.flatMap((ticket) => ticket.open.map((item) => ({ ...item, ticket })));
  const reviews = toReview.filter((change) => change.state === 'Updated' || change.state === 'New');
  const started = tickets.filter((ticket) => ticket.status === 'In progress');

  return (
    <>
      <PageHeader title="Today" />
      <Panel flush>
        <Group title="Needs you">
          {waiting.length + open.length === 0 && (
            <EmptyState title="You are clear">
              Nothing is waiting for you. Carry on with what is in progress.
            </EmptyState>
          )}
          <List label="Needs you">
            {waiting.map((agent) => (
              <ListRow
                key={agent.id}
                opener={<Link to="/$workspace/agents" params={params} />}
                mark={<StatusMark kind="attention">Agent asks</StatusMark>}
                title={agent.title}
                detail={agent.asks?.why}
                meta={agent.since}
                action={
                  <ButtonLink
                    variant="main"
                    link={<Link to="/$workspace/agents" params={params} />}
                  >
                    Answer
                  </ButtonLink>
                }
              />
            ))}
            {open
              .filter((item) => item.kind !== 'risk')
              .map(({ kind, text, detail, ticket }) => {
                const link = (
                  <Link
                    to="/$workspace/tickets/$ticket"
                    params={{ ...params, ticket: ticket.id }}
                  />
                );
                return (
                  <ListRow
                    key={text}
                    opener={link}
                    mark={
                      kind === 'blocker' ? (
                        <StatusMark kind="failure">Blocker</StatusMark>
                      ) : (
                        <StatusMark kind="idle">Waiting on</StatusMark>
                      )
                    }
                    title={text}
                    detail={detail}
                    meta={<code>{ticket.id}</code>}
                    action={
                      <ButtonLink link={link}>
                        {kind === 'blocker' ? 'Open ticket' : 'Follow up'}
                      </ButtonLink>
                    }
                  />
                );
              })}
          </List>
        </Group>
        <Group title="In progress">
          <List label="In progress">
            {started.map((ticket) => (
              <ListRow
                key={ticket.id}
                opener={
                  <Link
                    to="/$workspace/tickets/$ticket"
                    params={{ ...params, ticket: ticket.id }}
                  />
                }
                title={ticket.title}
                detail={
                  <>
                    <code>{ticket.id}</code> in {ticket.project}
                  </>
                }
                meta={ticket.tracked}
              />
            ))}
          </List>
        </Group>
        <Group title="Waiting for your review">
          <List label="Waiting for your review">
            {reviews.map((change) => (
              <ListRow
                key={change.id}
                opener={
                  <Link
                    to="/$workspace/reviews/$change"
                    params={{ ...params, change: change.id }}
                  />
                }
                title={change.title}
                detail={`${change.project}, by ${change.author}`}
                meta={change.age}
              />
            ))}
          </List>
        </Group>
      </Panel>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.group}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
