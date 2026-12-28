import { describe, expect, test } from 'bun:test';
import type { IssueTracker, IssueTrackerResult, TrackerWorkflow } from '@eng/core';
import {
  addWorldTicket,
  createJiraWorld,
  type JiraWorld,
  type WorldJiraTicket,
} from '../fakes/jira-world';

/** Runs one contract test suite against both the in-memory fake and the Jira adapter over HTTP. */
export function testIssueTracker(name: string, open: (world: JiraWorld) => IssueTracker) {
  describe(`IssueTracker (${name})`, () => {
    test('identifies the authenticated account', async () => {
      const world = createJiraWorld();
      const result = await open(world).whoAmI();
      expect(result).toEqual({
        ok: true,
        value: {
          accountId: 'acc-sam-1',
          displayName: 'Sam Rivera',
          email: 'sam@acme.com',
        },
      });
    });

    test('lists only open tickets assigned to the current user, newest updated first', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, {
        key: 'WEB-1',
        summary: 'Older open ticket',
        status: 'To Do',
        statusCategory: 'todo',
        updatedAt: '2026-01-04T09:00:00.000Z',
      });
      addWorldTicket(world, {
        key: 'WEB-2',
        summary: 'Active ticket',
        status: 'In Progress',
        statusCategory: 'in_progress',
        updatedAt: '2026-01-05T11:00:00.000Z',
      });
      addWorldTicket(world, {
        key: 'WEB-3',
        summary: 'Finished ticket',
        status: 'Done',
        statusCategory: 'done',
        updatedAt: '2026-01-05T12:00:00.000Z',
      });
      addWorldTicket(world, {
        key: 'WEB-4',
        summary: 'Assigned to someone else',
        assignee: 'Ana',
        assignedToMe: false,
      });

      const result = await open(world).listAssigned();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.complete).toBe(true);
      expect(result.value.tickets.map((ticket) => ticket.key)).toEqual(['WEB-2', 'WEB-1']);
      expect(result.value.tickets[0]).toMatchObject({
        key: 'WEB-2',
        summary: 'Active ticket',
        status: 'In Progress',
        statusCategory: 'in_progress',
        projectKey: 'WEB',
        inCurrentSprint: false,
        url: 'https://acme.atlassian.net/browse/WEB-2',
      });
    });

    test('reads ticket description, comments, transitions, and returns not_found when missing', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, {
        key: 'API-12',
        summary: 'Add rate limits',
        description: 'Limit requests per account.\n\nKeep error messages clear.',
        comments: [
          {
            id: 'c1',
            author: 'Ana',
            body: 'Should we return Retry-After?',
            createdAt: '2026-01-05T08:00:00.000Z',
            updatedAt: '2026-01-05T08:00:00.000Z',
          },
        ],
      });

      const tracker = open(world);
      const found = await tracker.readTicket('API-12');
      expect(found.ok).toBe(true);
      if (found.ok) {
        expect(found.value.description).toContain('Limit requests per account.');
        expect(found.value.description).toContain('Keep error messages clear.');
        expect(found.value.comments).toHaveLength(1);
        expect(found.value.comments[0]?.author).toBe('Ana');
        expect(found.value.transitions.some((item) => item.toStatus === 'In Review')).toBe(true);
      }

      const missing = await tracker.readTicket('NOPE-999');
      expect(missing).toMatchObject({ ok: false, problem: { kind: 'not_found' } });
    });

    test('transitions a ticket status and refuses invalid transitions', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, { key: 'WEB-10', summary: 'Fix login', status: 'In Progress' });
      const tracker = open(world);

      const moved = await tracker.transitionTicket('WEB-10', '31');
      expect(moved).toEqual({ ok: true, value: undefined });
      const detail = await tracker.readTicket('WEB-10');
      expect(detail).toMatchObject({ ok: true, value: { status: 'In Review' } });

      const bad = await tracker.transitionTicket('WEB-10', '999');
      expect(bad).toMatchObject({ ok: false, problem: { kind: 'refused' } });
    });

    test('marks the tickets of a current sprint, and lists its finished ones too', async () => {
      const world = createJiraWorld();
      const at = (minute: number) => `2026-01-05T09:0${minute}:00.000Z`;
      const add = (key: string, rest: Partial<WorldJiraTicket>) =>
        addWorldTicket(world, { key, summary: key, ...rest });
      add('WEB-1', { sprint: 'active', updatedAt: at(4) });
      add('WEB-2', { sprint: 'future', updatedAt: at(3) });
      add('WEB-3', { sprint: 'active', status: 'Done', statusCategory: 'done', updatedAt: at(2) });
      add('WEB-4', { status: 'Done', statusCategory: 'done', updatedAt: at(1) });
      const tracker = open(world);
      const read = async () => {
        const listed = await tracker.listAssigned();
        if (!listed.ok) throw new Error(listed.problem.message);
        const { tickets, sprintsRead } = listed.value;
        return {
          sprintsRead,
          tickets: tickets.map(({ key, inCurrentSprint }) => [key, inCurrentSprint]),
        };
      };
      expect(await read()).toEqual({
        sprintsRead: true,
        tickets: [
          ['WEB-1', true],
          ['WEB-2', false],
          ['WEB-3', true],
        ],
      });

      // A site without Jira Software still shows its tickets.
      world.hasSprintField = false;
      expect(await read()).toEqual({
        sprintsRead: false,
        tickets: [
          ['WEB-1', false],
          ['WEB-2', false],
        ],
      });
    });

    test('gives the statuses of a project in the order of its board', async () => {
      const world = createJiraWorld();
      world.statuses.set('WEB', [
        { name: 'Code review', category: 'in_progress' },
        { name: 'Done', category: 'done' },
        { name: 'In progress', category: 'in_progress' },
        { name: 'To do', category: 'todo' },
        { name: 'QA', category: 'in_progress' },
      ]);
      const columns = [
        { name: 'To do', statuses: ['To do'] },
        { name: 'Doing', statuses: ['In progress'] },
        { name: 'Check', statuses: ['Code review', 'QA', 'Of another project'] },
        { name: 'Done', statuses: ['Done'] },
      ];
      world.boards.push(
        {
          id: 1,
          type: 'scrum',
          projectKey: 'API',
          alsoShows: ['WEB'],
          columns: [...columns].reverse(),
          sprints: 'some',
        },
        { id: 2, type: 'scrum', projectKey: 'WEB', columns, sprints: 'some' },
      );
      expect(await open(world).readWorkflow('WEB')).toEqual({
        ok: true,
        value: {
          statuses: [
            { name: 'To do', category: 'todo' },
            { name: 'In progress', category: 'in_progress' },
            { name: 'Code review', category: 'in_progress' },
            { name: 'QA', category: 'in_progress' },
            { name: 'Done', category: 'done' },
          ],
          hasSprints: true,
        },
      });
    });

    test.each([
      { type: 'kanban', sprints: 'none' },
      { type: 'simple', sprints: 'none' },
      { type: 'simple', sprints: 'unsupported' },
    ] as const)('knows that a $type board with sprints $sprints has none', async (board) => {
      const world = createJiraWorld();
      const columns = [{ name: 'To Do', statuses: ['To Do'] }];
      world.boards.push({ id: 1, projectKey: 'OPS', columns, ...board });
      expect(await open(world).readWorkflow('OPS')).toMatchObject({
        ok: true,
        value: { hasSprints: false },
      });
    });

    test('without a board, or without permission to see it, orders by category and then as Jira does', async () => {
      const world = createJiraWorld();
      const tracker = open(world);
      const fallback: IssueTrackerResult<TrackerWorkflow> = {
        ok: true,
        value: {
          statuses: [
            { name: 'To Do', category: 'todo' },
            { name: 'In Review', category: 'in_progress' },
            { name: 'In Progress', category: 'in_progress' },
            { name: 'Done', category: 'done' },
          ],
          hasSprints: null,
        },
      };
      expect(await tracker.readWorkflow('WEB')).toEqual(fallback);
      world.boards.push({ id: 1, type: 'scrum', projectKey: 'WEB', columns: [], sprints: 'some' });
      world.boardAccess = 'forbidden';
      expect(await tracker.readWorkflow('WEB')).toEqual(fallback);
      world.boardAccess = 'down';
      expect(await tracker.readWorkflow('WEB')).toMatchObject({
        ok: false,
        problem: { kind: 'unreachable' },
      });
    });

    test('reports auth failures, rate limits, outages, and unexpected payloads cleanly', async () => {
      const world = createJiraWorld();
      const tracker = open(world);

      world.outage = 'token_refused';
      expect(await tracker.whoAmI()).toMatchObject({
        ok: false,
        problem: { kind: 'token_refused' },
      });

      world.outage = 'rate_limited';
      expect(await tracker.listAssigned()).toMatchObject({
        ok: false,
        problem: { kind: 'rate_limited' },
      });

      world.outage = 'down';
      expect(await tracker.listAssigned()).toMatchObject({
        ok: false,
        problem: { kind: 'unreachable' },
      });

      world.outage = 'bad_json';
      expect(await tracker.whoAmI()).toMatchObject({
        ok: false,
        problem: { kind: 'unexpected' },
      });
    });
  });
}
