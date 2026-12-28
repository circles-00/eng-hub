import type { TicketStatusCategory } from '@eng/contracts';
import {
  type JiraWorld,
  nextWorklogId,
  type WorldJiraTicket,
  type WorldJiraWorklog,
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
        const issues = [...world.tickets.values()]
          .filter((ticket) => ticket.assignedToMe && ticket.statusCategory !== 'done')
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(toJiraIssue);
        // Jira gives at most 100 with fields, whatever was asked for.
        const { nextPageToken = '0', maxResults = 50 } = (await request.json()) as {
          nextPageToken?: string;
          maxResults?: number;
        };
        const end = Number(nextPageToken) + Math.min(maxResults, 100);
        const isLast = end >= issues.length;
        return Response.json({
          issues: issues.slice(Number(nextPageToken), end),
          isLast,
          ...(isLast ? {} : { nextPageToken: String(end) }),
        });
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

      const worklogItemMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/worklog\/([^/]+)$/.exec(pathname);
      if (worklogItemMatch && request.method === 'PUT') {
        const key = decodeURIComponent(worklogItemMatch[1] ?? '');
        const worklogId = decodeURIComponent(worklogItemMatch[2] ?? '');
        if (world.failWorklogForKey === key) {
          return Response.json({ errorMessages: ['Upstream error'] }, { status: 503 });
        }
        const ticket = world.tickets.get(key);
        const existing = ticket?.worklogs.find((item) => item.id === worklogId);
        if (!ticket || !existing) {
          return Response.json({ errorMessages: ['Worklog does not exist'] }, { status: 404 });
        }
        const body = (await request.json()) as {
          started?: string;
          timeSpentSeconds?: number;
          comment?: unknown;
        };
        const validation = validateWorklogBody(body);
        if (validation) return Response.json({ errorMessages: [validation] }, { status: 400 });
        existing.startedAt = normalizeTimestamp(body.started ?? '');
        existing.timeSpentSeconds = body.timeSpentSeconds ?? 0;
        // What a request leaves out stays as it was.
        if (body.comment !== undefined) existing.comment = extractAdfText(body.comment);
        if (world.loseAnswerForKey === key) return new Response('Gateway', { status: 504 });
        return Response.json(toJiraWorklog(existing));
      }

      const worklogListMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/.exec(pathname);
      if (worklogListMatch) {
        const key = decodeURIComponent(worklogListMatch[1] ?? '');
        const ticket = world.tickets.get(key);
        if (request.method === 'POST') {
          if (world.failWorklogForKey === key) {
            return Response.json({ errorMessages: ['Upstream error'] }, { status: 503 });
          }
          if (!ticket) {
            return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
          }
          const body = (await request.json()) as {
            started?: string;
            timeSpentSeconds?: number;
            comment?: unknown;
            properties?: { key: string; value: unknown }[];
          };
          const validation = validateWorklogBody(body);
          if (validation) return Response.json({ errorMessages: [validation] }, { status: 400 });
          const [property] = body.properties ?? [];
          const created = {
            id: nextWorklogId(world),
            startedAt: normalizeTimestamp(body.started ?? ''),
            timeSpentSeconds: body.timeSpentSeconds ?? 0,
            comment: extractAdfText(body.comment),
            marker: property ? JSON.stringify(property) : null,
          };
          ticket.worklogs.push(created);
          if (world.loseAnswerForKey === key) return new Response('Gateway', { status: 504 });
          return Response.json(toJiraWorklog(created), { status: 201 });
        }
        if (request.method === 'GET') {
          if (!ticket) {
            return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
          }
          const startAt = Number(url.searchParams.get('startAt') ?? 0);
          const maxResults = Number(url.searchParams.get('maxResults') ?? 5_000);
          const withProperties = url.searchParams.get('expand') === 'properties';
          return Response.json({
            startAt,
            maxResults,
            total: ticket.worklogs.length,
            worklogs: ticket.worklogs.slice(startAt, startAt + maxResults).map((worklog) => ({
              ...toJiraWorklog(worklog),
              ...(withProperties
                ? { properties: worklog.marker ? [JSON.parse(worklog.marker)] : [] }
                : {}),
            })),
          });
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

function validateWorklogBody(body: { started?: string; timeSpentSeconds?: number }): string | null {
  if (typeof body.timeSpentSeconds !== 'number' || body.timeSpentSeconds < 60) {
    return 'timeSpentSeconds must be at least 60.';
  }
  if (
    typeof body.started !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$/.test(body.started)
  ) {
    return 'started must be formatted as yyyy-MM-ddTHH:mm:ss.SSS+0000.';
  }
  return null;
}

function toJiraCategoryKey(category: TicketStatusCategory): string {
  if (category === 'in_progress') return 'indeterminate';
  if (category === 'done') return 'done';
  return 'new';
}

function toJiraTimestamp(iso: string): string {
  return new Date(iso).toISOString().replace('Z', '+0000');
}

function normalizeTimestamp(raw: string): string {
  return new Date(raw.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).toISOString();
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

function extractAdfText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value !== 'object' || value === null) return '';
  const node = value as { type?: unknown; text?: unknown; content?: unknown };
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  const separator = node.type === 'doc' ? '\n\n' : '';
  return node.content.map(extractAdfText).filter(Boolean).join(separator).trim();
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

function toJiraWorklog(worklog: WorldJiraWorklog) {
  return {
    id: worklog.id,
    started: toJiraTimestamp(worklog.startedAt),
    timeSpentSeconds: worklog.timeSpentSeconds,
    ...(worklog.comment ? { comment: toAdf(worklog.comment) } : {}),
  };
}
