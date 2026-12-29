import { describe, expect, it } from 'bun:test';
import { createRedmineClient } from './redmine';

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  }) as typeof globalThis.fetch;
}

describe('createRedmineClient', () => {
  it('sends X-Redmine-API-Key and reads current user, projects, trackers and activities', async () => {
    const seenKeys: (string | null)[] = [];
    const open = createRedmineClient({
      fetch: mockFetch((url, init) => {
        const headers = new Headers(init?.headers);
        seenKeys.push(headers.get('X-Redmine-API-Key'));
        if (url.endsWith('/users/current.json')) {
          return Response.json({
            user: { id: 11, login: 'nikola', firstname: 'Nikola', lastname: 'Krezeski' },
          });
        }
        if (url.includes('/projects.json')) {
          return Response.json({
            projects: [{ id: 1, name: 'Cogniveil', identifier: 'cogniveil' }],
          });
        }
        if (url.endsWith('/trackers.json')) {
          return Response.json({
            trackers: [
              { id: 1, name: 'Bug' },
              { id: 2, name: 'Feature' },
            ],
          });
        }
        if (url.endsWith('/enumerations/time_entry_activities.json')) {
          return Response.json({
            time_entry_activities: [
              { id: 9, name: 'Development', is_default: false, active: true },
              { id: 12, name: 'Retired', is_default: false, active: false },
            ],
          });
        }
        return new Response('not found', { status: 404 });
      }),
    });

    const client = open({ address: 'https://redmine.example.com/', token: 'secret-key' });
    const me = await client.whoAmI();
    expect(me).toEqual({
      ok: true,
      value: { id: 11, login: 'nikola', displayName: 'Nikola Krezeski' },
    });

    const projects = await client.listProjects();
    expect(projects).toEqual({
      ok: true,
      value: [{ id: 1, name: 'Cogniveil', identifier: 'cogniveil' }],
    });

    const trackers = await client.listTrackers();
    expect(trackers.ok && trackers.value.length).toBe(2);

    const activities = await client.listActivities();
    expect(activities).toEqual({
      ok: true,
      value: [{ id: 9, name: 'Development', isDefault: false }],
    });
    expect(seenKeys.every((k) => k === 'secret-key')).toBe(true);
  });

  it('searches issues by subject, creates issues and creates time entries', async () => {
    const open = createRedmineClient({
      fetch: mockFetch(async (url, init) => {
        if (url.includes('/issues.json?status_id=*') && init?.method === 'GET') {
          return Response.json({
            issues: [
              {
                id: 287,
                subject: 'COG-2583 - Fix bug',
                project: { id: 1, name: 'Cogniveil' },
                status: { id: 1, name: 'New', is_closed: false },
              },
            ],
          });
        }
        if (url.endsWith('/issues.json') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { issue: { subject: string } };
          return Response.json({
            issue: {
              id: 300,
              subject: body.issue.subject,
              project: { id: 1, name: 'Cogniveil' },
              status: { id: 1, name: 'New', is_closed: false },
            },
          });
        }
        if (url.endsWith('/time_entries.json') && init?.method === 'POST') {
          return Response.json({
            time_entry: {
              id: 1700,
              project: { id: 1, name: 'Cogniveil' },
              issue: { id: 300 },
              activity: { id: 9, name: 'Development' },
              hours: 1.5,
              comments: 'Fix COG-2583',
              spent_on: '2026-12-23',
            },
          });
        }
        return new Response('not found', { status: 404 });
      }),
    });

    const client = open({ address: 'https://redmine.example.com', token: 'key' });
    const found = await client.findIssuesBySubject('COG-2583');
    expect(found.ok && found.value[0]?.url).toBe('https://redmine.example.com/issues/287');

    const created = await client.createIssue({
      projectId: 1,
      subject: 'COG-2590 - New task',
      trackerId: 2,
      assignedToId: 11,
    });
    expect(created.ok && created.value.id).toBe(300);

    const entry = await client.createTimeEntry({
      issueId: 300,
      spentOn: '2026-12-23',
      hours: 1.5,
      activityId: 9,
      comments: 'Fix COG-2583',
    });
    expect(entry.ok && entry.value.id).toBe(1700);
  });

  it('maps 401 and 422 responses cleanly without leaking the token', async () => {
    const open = createRedmineClient({
      fetch: mockFetch((url) => {
        if (url.includes('/users/current.json')) return new Response('', { status: 401 });
        return Response.json({ errors: ['Activity cannot be blank'] }, { status: 422 });
      }),
    });
    const client = open({ address: 'https://redmine.example.com', token: 'super-secret' });

    const who = await client.whoAmI();
    expect(who.ok).toBe(false);
    if (!who.ok) {
      expect(who.problem.kind).toBe('token_refused');
      expect(who.problem.message).not.toContain('super-secret');
    }

    const te = await client.createTimeEntry({
      issueId: 1,
      spentOn: '2026-12-23',
      hours: 1,
      activityId: 9,
    });
    expect(te.ok).toBe(false);
    if (!te.ok) {
      expect(te.problem.kind).toBe('refused');
      expect(te.problem.message).toContain('Activity cannot be blank');
    }
  });
});
