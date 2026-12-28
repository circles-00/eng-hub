import type { TicketStatusCategory } from '@eng/contracts';
import {
  type JiraWorld,
  type WorldJiraBoard,
  type WorldJiraStatus,
  type WorldJiraTicket,
  worldBoards,
  worldStatuses,
} from '../jira-world';

/** Realistic local HTTP fake Jira Cloud REST API v3 server for contract, hub, and e2e tests. */
export function serveJira(world: JiraWorld, credentials: { email: string; token: string }) {
  const expectedAuth = `Basic ${Buffer.from(`${credentials.email}:${credentials.token}`).toString('base64')}`;

  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      world.requests += 1;
      if (world.delayMs) await Bun.sleep(world.delayMs);

      if (world.outage === 'down') {
        return Response.json({ errorMessages: ['Service unavailable'] }, { status: 503 });
      }
      if (world.outage === 'rate_limited') {
        return Response.json(
          { errorMessages: ['Rate limit exceeded'] },
          { status: 429, headers: { 'retry-after': '30' } },
        );
      }
      if (world.outage === 'bad_json') {
        return new Response('<html>not json</html>', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (
        world.outage === 'token_refused' ||
        request.headers.get('authorization') !== expectedAuth
      ) {
        return Response.json({ errorMessages: ['Client must be authenticated'] }, { status: 401 });
      }

      const url = new URL(request.url);
      const { pathname } = url;

      if (request.method === 'GET' && pathname === '/rest/api/3/myself') {
        return Response.json({
          accountId: world.user.accountId,
          displayName: world.user.displayName,
          emailAddress: world.user.email,
        });
      }

      if (request.method === 'POST' && pathname === '/rest/api/3/search/jql') {
        // Jira gives at most 100 with fields, whatever was asked for.
        const {
          jql,
          nextPageToken = '0',
          maxResults = 50,
        } = (await request.json()) as {
          jql: string;
          nextPageToken?: string;
          maxResults?: number;
        };
        const matches = jqlMatchers[jql];
        if (!matches || (jql.includes('sprint') && !world.hasSprintField)) {
          return Response.json(
            { errorMessages: [`Field 'sprint' does not exist or you do not have permission.`] },
            { status: 400 },
          );
        }
        const issues = [...world.tickets.values()]
          .filter((ticket) => ticket.assignedToMe && matches(ticket))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(toJiraIssue);
        const end = Number(nextPageToken) + Math.min(maxResults, 100);
        const isLast = end >= issues.length;
        return Response.json({
          issues: issues.slice(Number(nextPageToken), end),
          isLast,
          ...(isLast ? {} : { nextPageToken: String(end) }),
        });
      }

      const statusesMatch = /^\/rest\/api\/3\/project\/([^/]+)\/statuses$/.exec(pathname);
      if (statusesMatch) {
        const statuses = worldStatuses(world, decodeURIComponent(statusesMatch[1] ?? ''));
        // Each issue type lists its own, and most are the same.
        return Response.json(
          ['Story', 'Bug'].map((name) => ({ name, statuses: statuses.map(toJiraStatus) })),
        );
      }

      if (pathname.startsWith('/rest/agile/1.0/board')) {
        await Bun.sleep(world.boardDelayMs);
        return answerBoards(world, url);
      }

      const transitionsMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(pathname);
      if (transitionsMatch) {
        const key = decodeURIComponent(transitionsMatch[1] ?? '');
        const ticket = world.tickets.get(key);
        if (!ticket) {
          return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
        }
        if (request.method === 'GET') {
          return Response.json({
            transitions: ticket.transitions
              .filter((transition) => transition.toStatus !== ticket.status)
              .map((transition) => ({
                id: transition.id,
                name: transition.name,
                to: {
                  name: transition.toStatus,
                  statusCategory: { key: toJiraCategoryKey(transition.toCategory) },
                },
              })),
          });
        }
        if (request.method === 'POST') {
          const body = (await request.json()) as { transition?: { id?: string } };
          const id = body.transition?.id;
          const transition = ticket.transitions.find(
            (candidate) => candidate.id === id && candidate.toStatus !== ticket.status,
          );
          if (!transition) {
            return Response.json(
              { errorMessages: [`Transition ${id ?? ''} is not valid.`] },
              { status: 400 },
            );
          }
          ticket.status = transition.toStatus;
          ticket.statusCategory = transition.toCategory;
          return new Response(null, { status: 204 });
        }
      }

      const issueMatch = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(pathname);
      if (issueMatch && request.method === 'GET') {
        const key = decodeURIComponent(issueMatch[1] ?? '');
        const ticket = world.tickets.get(key);
        if (!ticket) {
          return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
        }
        return Response.json(toJiraIssue(ticket));
      }

      return Response.json({ errorMessages: ['Not found'] }, { status: 404 });
    },
  });
}

const jqlMatchers: Record<string, (ticket: WorldJiraTicket) => boolean> = {
  'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC': (ticket) =>
    ticket.statusCategory !== 'done',
  'assignee = currentUser() AND sprint in openSprints() ORDER BY updated DESC': (ticket) =>
    ticket.sprint === 'active',
};

function answerBoards(world: JiraWorld, url: URL): Response {
  if (world.boardAccess === 'forbidden') {
    return Response.json({ errorMessages: ['No Jira Software licence'] }, { status: 403 });
  }
  if (world.boardAccess === 'down') {
    return Response.json({ errorMessages: ['Service unavailable'] }, { status: 503 });
  }
  const match = /^\/rest\/agile\/1\.0\/board(?:\/(\d+)\/(configuration|sprint))?$/.exec(
    url.pathname,
  );
  const [, id, part] = match ?? [];
  if (match && !id) {
    const boards = worldBoards(world, url.searchParams.get('projectKeyOrId') ?? '');
    return Response.json({
      startAt: 0,
      maxResults: 50,
      total: boards.length,
      isLast: true,
      values: boards.map(({ id, type, projectKey }) => ({
        id,
        name: `${projectKey} board`,
        type,
        location: { projectKey },
      })),
    });
  }
  const board = world.boards.find((candidate) => String(candidate.id) === id);
  if (!board) return Response.json({ errorMessages: ['Board not found'] }, { status: 404 });
  if (part === 'configuration') return Response.json(toBoardConfiguration(board));
  if (board.sprints === 'unsupported') {
    return Response.json(
      { errorMessages: ['The board does not support sprints'] },
      { status: 400 },
    );
  }
  return Response.json({
    startAt: 0,
    maxResults: 1,
    isLast: true,
    values: board.sprints === 'some' ? [{ id: 37, state: 'active', name: 'Sprint 1' }] : [],
  });
}

function toBoardConfiguration({ id, columns }: WorldJiraBoard) {
  return {
    id,
    name: 'Board',
    columnConfig: {
      constraintType: 'none',
      columns: columns.map(({ name, statuses }) => ({
        name,
        statuses: statuses.map((status) => ({ id: statusId(status) })),
      })),
    },
  };
}

const statusId = (name: string) => `status-${name}`;

function toJiraStatus({ name, category }: WorldJiraStatus) {
  return { id: statusId(name), name, statusCategory: { key: toJiraCategoryKey(category) } };
}

function toJiraCategoryKey(category: TicketStatusCategory): string {
  if (category === 'in_progress') return 'indeterminate';
  if (category === 'done') return 'done';
  return 'new';
}

function toJiraTimestamp(iso: string): string {
  return new Date(iso).toISOString().replace('Z', '+0000');
}

function toAdf(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (!trimmed) return { type: 'doc', version: 1, content: [] };
  return {
    type: 'doc',
    version: 1,
    content: trimmed.split(/\n\n+/).map((paragraph) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: paragraph }],
    })),
  };
}

function toJiraIssue(ticket: WorldJiraTicket) {
  return {
    key: ticket.key,
    fields: {
      summary: ticket.summary,
      status: {
        name: ticket.status,
        statusCategory: { key: toJiraCategoryKey(ticket.statusCategory) },
      },
      priority: ticket.priority ? { name: ticket.priority } : null,
      issuetype: ticket.issueType ? { name: ticket.issueType } : null,
      project: { key: ticket.projectKey },
      assignee: ticket.assignee ? { displayName: ticket.assignee } : null,
      updated: toJiraTimestamp(ticket.updatedAt),
      description: toAdf(ticket.description),
      comment: {
        comments: ticket.comments.map((comment) => ({
          id: comment.id,
          author: { displayName: comment.author },
          body: toAdf(comment.body),
          created: toJiraTimestamp(comment.createdAt),
          updated: toJiraTimestamp(comment.updatedAt),
        })),
      },
    },
  };
}
