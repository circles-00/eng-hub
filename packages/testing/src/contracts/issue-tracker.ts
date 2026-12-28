import { describe, expect, test } from 'bun:test';
import type { IssueTracker } from '@eng/core';
import { addWorldTicket, createJiraWorld, type JiraWorld } from '../fakes/jira-world';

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

    test('creates and updates a worklog without duplicating it', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, { key: 'WEB-20', summary: 'Track work' });
      const tracker = open(world);

      const input = {
        startedAt: '2026-01-05T09:00:00.000Z',
        timeSpentSeconds: 1800,
        comment: 'Initial implementation',
      };
      const created = await tracker.addWorklog('WEB-20', input, 'try-1');
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.value.timeSpentSeconds).toBe(1800);
      expect(created.value.comment).toBe('Initial implementation');
      expect(world.tickets.get('WEB-20')?.worklogs).toHaveLength(1);

      const updated = await tracker.updateWorklog('WEB-20', created.value.id, {
        startedAt: '2026-01-05T09:00:00.000Z',
        timeSpentSeconds: 3600,
        comment: 'Updated with tests',
      });
      expect(updated).toEqual({
        ok: true,
        value: {
          id: created.value.id,
          startedAt: '2026-01-05T09:00:00.000Z',
          timeSpentSeconds: 3600,
          comment: 'Updated with tests',
        },
      });
      expect(world.tickets.get('WEB-20')?.worklogs).toHaveLength(1);

      const missingWorklog = await tracker.updateWorklog('WEB-20', 'no-such-id', {
        startedAt: '2026-01-05T09:00:00.000Z',
        timeSpentSeconds: 600,
        comment: 'Missing',
      });
      expect(missingWorklog).toMatchObject({ ok: false, problem: { kind: 'not_found' } });
    });

    test('lists worklogs with the marker each was added with', async () => {
      const world = createJiraWorld();
      const byHand = {
        id: '1',
        startedAt: '2026-01-04T09:00:00.000Z',
        timeSpentSeconds: 600,
        comment: 'By hand',
      };
      addWorldTicket(world, {
        key: 'WEB-21',
        summary: 'Track work',
        worklogs: [{ ...byHand, marker: null }],
      });
      const tracker = open(world);
      const input = {
        startedAt: '2026-01-05T09:00:00.000Z',
        timeSpentSeconds: 1800,
        comment: '',
      };
      const created = await tracker.addWorklog('WEB-21', input, 'try-1');
      if (!created.ok) throw new Error(created.problem.message);

      expect(await tracker.listWorklogs('WEB-21')).toEqual({
        ok: true,
        value: [
          { ...byHand, marker: null },
          { ...input, id: created.value.id, marker: 'try-1' },
        ],
      });
      expect(await tracker.listWorklogs('NOPE-1')).toMatchObject({
        ok: false,
        problem: { kind: 'not_found' },
      });
    });

    test('finds a worklog that was saved although the answer was lost', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, { key: 'WEB-22', summary: 'Track work' });
      world.loseAnswerForKey = 'WEB-22';
      const tracker = open(world);
      const input = {
        startedAt: '2026-01-05T09:00:00.000Z',
        timeSpentSeconds: 1800,
        comment: 'Note',
      };
      expect(await tracker.addWorklog('WEB-22', input, 'try-1')).toMatchObject({
        ok: false,
        problem: { kind: 'unreachable' },
      });
      expect(await tracker.listWorklogs('WEB-22')).toMatchObject({
        ok: true,
        value: [{ ...input, marker: 'try-1' }],
      });
    });

    test('clears the comment of a worklog', async () => {
      const world = createJiraWorld();
      addWorldTicket(world, { key: 'WEB-23', summary: 'Track work' });
      const tracker = open(world);
      const input = { startedAt: '2026-01-05T09:00:00.000Z', timeSpentSeconds: 1800 };
      const created = await tracker.addWorklog('WEB-23', { ...input, comment: 'Note' }, 'try-1');
      if (!created.ok) throw new Error(created.problem.message);
      const cleared = await tracker.updateWorklog('WEB-23', created.value.id, {
        ...input,
        comment: '',
      });
      expect(cleared).toMatchObject({ ok: true, value: { comment: '' } });
      expect(world.tickets.get('WEB-23')?.worklogs[0]?.comment).toBe('');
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
