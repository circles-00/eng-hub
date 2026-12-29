import { expect, test } from 'bun:test';
import { addWorldTicket, setUpDay } from '@eng/testing';
import { findTicket, findTickets } from './find-tickets';
import { addDayNote, changeDayNote } from './notes';
import { readStandup } from './standup';
import { addTimeEntry } from './timer';

const tz = 'UTC';

test('a standup has the last day at work, what is next and what is in the way', async () => {
  // The clock says Monday.
  const { makeWorkspace, services } = setUpDay();
  const { context, world } = makeWorkspace('Acme', 'https://acme.atlassian.net');
  addTimeEntry(context, {
    entryId: 'friday',
    ticketKey: 'WEB-1',
    ticketSummary: 'Fix sign-in',
    spent: { kind: 'day', day: '2026-01-02', seconds: 7_200 },
    comment: 'Found the cause',
  });
  const ticket = (key: string, statusCategory: 'todo' | 'in_progress' | 'done', isPlanned = true) =>
    addWorldTicket(world, {
      ...{ key, summary: `Do ${key}`, status: statusCategory, statusCategory },
      sprint: isPlanned ? 'active' : null,
    });
  ticket('WEB-4', 'todo', false);
  ticket('WEB-3', 'done');
  ticket('WEB-2', 'todo');
  ticket('WEB-1', 'in_progress');
  const wait = addDayNote(context, services.clock, { kind: 'waiting_on', text: 'API keys' });
  addDayNote(context, services.clock, { kind: 'blocker', text: 'Staging is down' });
  if (wait.ok) changeDayNote(context, services.clock, wait.value.id, { resolved: true });

  const standup = await readStandup(services, context, { tz });
  expect(standup.yesterday).toMatchObject({
    date: '2026-01-02',
    totalSeconds: 7_200,
    entries: [{ ticketKey: 'WEB-1', comment: 'Found the cause' }],
    resolved: [],
  });
  expect(standup.next.tickets.map(({ key }) => key)).toEqual(['WEB-1', 'WEB-2', 'WEB-4']);
  expect(standup.blocked.map(({ text }) => text)).toEqual(['Staging is down']);

  world.outage = 'down';
  const without = await readStandup(services, context, { tz });
  expect(without.next.tickets).toEqual([]);
  expect(without.next.problems).toMatchObject([{ site: 'acme.atlassian.net' }]);
  expect(without.yesterday.totalSeconds).toBe(7_200);
});

test('an empty workspace has an empty standup', async () => {
  const { makeWorkspace, services } = setUpDay();
  const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
  expect(await readStandup(services, context, { tz })).toMatchObject({
    yesterday: { date: '2026-01-04', totalSeconds: 0, entries: [] },
    next: { tickets: [], problems: [], reviews: [] },
    blocked: [],
  });
});

test('finds tickets on every site, and asks which one when two have the same key', async () => {
  const { makeWorkspace, connect, services } = setUpDay();
  const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
  const other = connect(context, 'https://old.atlassian.net');
  addWorldTicket(world, { key: 'WEB-1', summary: 'Fix sign-in' });
  addWorldTicket(other.world, { key: 'WEB-1', summary: 'Something else' });
  addWorldTicket(other.world, { key: 'OPS-7', summary: 'Renew certificate' });

  const found = async (search?: string) =>
    (await findTickets(context, services, search)).tickets.map(({ summary }) => summary).sort();
  expect(await found()).toEqual(['Fix sign-in', 'Renew certificate', 'Something else']);
  expect(await found('ops renew')).toEqual(['Renew certificate']);
  expect(await found('nothing like it')).toEqual([]);

  expect(await findTicket(context, services, { ticketKey: 'OPS-7' })).toMatchObject({
    value: { summary: 'Renew certificate' },
  });
  const unclear = await findTicket(context, services, { ticketKey: 'WEB-1' });
  expect(!unclear.ok && unclear.problem.message).toContain(`${connection.id} for acme`);
  const one = { ticketKey: 'WEB-1', connectionId: connection.id };
  expect(await findTicket(context, services, one)).toMatchObject({
    value: { summary: 'Fix sign-in' },
  });
  expect(await findTicket(context, services, { ticketKey: 'WEB-9' })).toMatchObject({
    problem: { code: 'not_found' },
  });
  other.world.outage = 'down';
  expect(await findTicket(context, services, { ticketKey: 'WEB-9' })).toMatchObject({
    problem: { code: 'unavailable' },
  });
});
