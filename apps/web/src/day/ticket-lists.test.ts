import { expect, test } from 'bun:test';
import type { ListedTicket, RecentTicket } from '@eng/contracts';
import { sortTickets } from './jira-queries';
import { ticketChoices } from './ticket-choices';
import { filterTickets, noFilters, projectsWithoutSprints } from './ticket-filters';

const ticket = (key: string, rest: Partial<ListedTicket> = {}): ListedTicket => ({
  key,
  summary: `Title of ${key}`,
  status: 'To do',
  statusCategory: 'todo',
  priority: null,
  issueType: null,
  projectKey: key.split('-')[0] ?? '',
  projectName: null,
  projectId: null,
  assignee: null,
  updatedAt: '2026-01-05T09:00:00.000Z',
  url: '',
  trackedSeconds: 0,
  connectionId: 'acme',
  site: 'acme.atlassian.net',
  inCurrentSprint: false,
  ...rest,
});

const recent = (ticketKey: string, connectionId: string | null = 'acme'): RecentTicket => ({
  ticketKey,
  ticketSummary: null,
  connectionId,
});

const keys = (items: readonly { key: string }[]) => items.map(({ key }) => key);

test('filters combine, and the sprint hides nothing from a site that didn’t say', () => {
  const tickets = [
    ticket('WEB-1', { inCurrentSprint: true, status: 'Code Review' }),
    ticket('WEB-2', { status: 'Code review', summary: 'Keyboard navigation' }),
    ticket('API-1', { connectionId: 'side' }),
  ];
  const shown = (filters: Partial<typeof noFilters>) =>
    keys(
      filterTickets(
        tickets,
        { ...noFilters, ...filters },
        ({ connectionId }) => connectionId === 'acme',
      ),
    );
  expect(shown({})).toEqual(['WEB-1', 'WEB-2', 'API-1']);
  expect(shown({ sprint: true })).toEqual(['WEB-1', 'API-1']);
  expect(shown({ status: 'Code Review' })).toEqual(['WEB-1', 'WEB-2']);
  expect(shown({ project: 'API' })).toEqual(['API-1']);
  expect(shown({ text: 'nav  web-2' })).toEqual(['WEB-2']);
  expect(shown({ sprint: true, text: 'keyboard' })).toEqual([]);
});

test('names projects without sprints only when the sprint hides their tickets, per site', () => {
  const site = (connectionId: string, tickets: ListedTicket[], ...withoutSprints: string[]) => ({
    tickets: tickets.map((item) => ({ ...item, connectionId, site: `${connectionId}.example` })),
    workflows: [...new Set(tickets.map(({ projectKey }) => projectKey))].map((projectKey) => ({
      projectKey,
      statuses: [],
      hasSprints: !withoutSprints.includes(projectKey),
    })),
  });
  const named = (...sites: ReturnType<typeof site>[]) =>
    projectsWithoutSprints(
      sites,
      sites.flatMap(({ tickets }) => tickets.filter((item) => !item.inCurrentSprint)),
    );
  const inSprint = { inCurrentSprint: true };
  expect(named(site('acme', [ticket('WEB-1'), ticket('OPS-1')], 'OPS'))).toEqual(['OPS']);
  // Its board has no sprint, but a ticket of it is in one of another board.
  expect(named(site('acme', [ticket('OPS-1', inSprint), ticket('OPS-2')], 'OPS'))).toEqual([]);
  const scrum = site('acme', [ticket('WEB-1')]);
  expect(named(scrum, site('side', [ticket('WEB-1')], 'WEB'))).toEqual(['WEB on side.example']);
  const kanban = site('side', [ticket('OPS-1')], 'OPS');
  expect(projectsWithoutSprints([scrum, kanban], scrum.tickets)).toEqual([]);
});

test('offers recent tickets, then the current sprint, then the rest, each once', () => {
  const listed = [ticket('WEB-1'), ticket('WEB-2', { inCurrentSprint: true }), ticket('WEB-3')];
  const choices = ticketChoices([recent('WEB-3', null), recent('OLD-9')], listed, '', 'acme');
  expect(choices.map(({ key, why }) => [key, why])).toEqual([
    ['WEB-3', 'Recent'],
    ['OLD-9', 'Recent'],
    ['WEB-2', 'Current sprint'],
    ['WEB-1', null],
  ]);
  expect(choices[0]).toMatchObject({ summary: 'Title of WEB-3', connectionId: 'acme' });
});

test('takes a key that isn’t in the list, also with nothing from Jira', () => {
  expect(ticketChoices([], [], 'ops-12', 'acme')).toEqual([
    { key: 'OPS-12', summary: null, connectionId: 'acme', why: 'Not in your tickets' },
  ]);
  expect(keys(ticketChoices([], [ticket('WEB-1'), ticket('WEB-12')], 'web-1', null))).toEqual([
    'WEB-1',
    'WEB-12',
  ]);
  expect(ticketChoices([], [ticket('WEB-1')], 'nothing', null)).toEqual([]);
});

test('Today only lists In Progress tickets, not Awaiting Review or other intermediate statuses', () => {
  const tickets = [
    ticket('WEB-1', { status: 'In Progress', statusCategory: 'in_progress' }),
    ticket('WEB-2', { status: 'Awaiting Review', statusCategory: 'in_progress' }),
    ticket('WEB-3', { status: 'In Review', statusCategory: 'in_progress' }),
    ticket('WEB-4', { status: 'in progress', statusCategory: 'in_progress' }),
    ticket('WEB-5', { status: 'QA', statusCategory: 'in_progress' }),
    ticket('WEB-6', { status: 'To Do', statusCategory: 'todo', inCurrentSprint: true }),
  ];
  const { inProgress, next } = sortTickets({
    loaded: [{ data: { tickets } }],
  });
  expect(keys(inProgress)).toEqual(['WEB-1', 'WEB-4']);
  expect(next?.key).toBe('WEB-6');
});
