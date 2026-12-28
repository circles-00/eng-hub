import { expect, test } from 'bun:test';
import type { ProjectWorkflow, TicketStatus } from '@eng/contracts';
import { orderStatuses } from './status-order';

const todo = (name: string): TicketStatus => ({ name, category: 'todo' });
const doing = (name: string): TicketStatus => ({ name, category: 'in_progress' });
const done = (name: string): TicketStatus => ({ name, category: 'done' });

const workflow = (projectKey: string, ...statuses: TicketStatus[]): ProjectWorkflow => ({
  projectKey,
  statuses,
  hasSprints: null,
});

const web = workflow(
  'WEB',
  todo('To do'),
  doing('In progress'),
  doing('Code review'),
  doing('QA'),
  done('Done'),
);

test('one project keeps the order of its board, whatever order tickets come in', () => {
  const present = [doing('Code review'), todo('To do'), done('Done'), doing('In progress')];
  expect(orderStatuses([web], present)).toEqual([
    'to do',
    'in progress',
    'code review',
    'qa',
    'done',
  ]);
});

test('a board may put a status where its category wouldn’t', () => {
  const api = workflow('API', todo('To do'), doing('Building'), todo('Ready for QA'), done('Done'));
  expect(orderStatuses([api], [])).toEqual(['to do', 'building', 'ready for qa', 'done']);
});

test('a second board is fitted between the statuses they share, not mixed into the first', () => {
  const ops = workflow('OPS', todo('To Do'), doing('Building'), doing('Testing'), done('Done'));
  const expected = ['to do', 'in progress', 'code review', 'qa', 'building', 'testing', 'done'];
  expect(orderStatuses([web, ops], [])).toEqual(expected);
  expect(orderStatuses([ops, web], [])).toEqual(expected);
});

test('a status stays between its own neighbours', () => {
  const ops = workflow('OPS', doing('In progress'), doing('Blocked'), doing('Code review'));
  expect(orderStatuses([web, ops], [])).toEqual([
    'to do',
    'in progress',
    'blocked',
    'code review',
    'qa',
    'done',
  ]);
});

test('boards that contradict each other still give every status once', () => {
  const back = workflow('OPS', done('Done'), doing('QA'), doing('Fixing'), todo('To do'));
  expect(orderStatuses([web, back], []).toSorted()).toEqual(
    ['to do', 'in progress', 'code review', 'qa', 'done', 'fixing'].toSorted(),
  );
});

test('without a workflow, or for a status it doesn’t have, the category decides', () => {
  const present = [done('Closed'), doing('Zeta'), doing('Alpha'), todo('Later')];
  expect(orderStatuses([], present)).toEqual(['later', 'zeta', 'alpha', 'closed']);
  expect(orderStatuses([web], [todo('Backlog'), doing('Waiting')])).toEqual([
    'to do',
    'backlog',
    'in progress',
    'code review',
    'qa',
    'waiting',
    'done',
  ]);
});
