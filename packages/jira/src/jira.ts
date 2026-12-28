import type { TicketStatus, TicketStatusCategory } from '@eng/contracts';
import type {
  IssueTracker,
  IssueTrackerProblem,
  IssueTrackerResult,
  TrackerComment,
  TrackerTicket,
  TrackerTicketDetail,
  TrackerTransition,
  TrackerUser,
  TrackerWorkflow,
} from '@eng/core';
import { z } from 'zod';
import { adfToText, normalizeJiraTimestamp } from './adf';

const timeoutMs = 25_000;
const mostRedirects = 3;
const ticketsPerPage = 100;
const mostTicketPages = 10;
const myselfSchema = z.object({
  accountId: z.string().min(1),
  displayName: z.string().min(1),
  emailAddress: z.string().optional().nullable(),
});

const statusSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  statusCategory: z
    .object({
      key: z.string(),
    })
    .optional(),
});

const commentEntrySchema = z.object({
  id: z.string(),
  author: z
    .object({
      displayName: z.string().optional(),
    })
    .optional()
    .nullable(),
  body: z.unknown(),
  created: z.string(),
  updated: z.string().optional(),
});

const issueFieldsSchema = z.object({
  summary: z.string(),
  status: statusSchema,
  priority: z.object({ name: z.string() }).optional().nullable(),
  issuetype: z.object({ name: z.string() }).optional().nullable(),
  project: z.object({ key: z.string() }).optional().nullable(),
  assignee: z.object({ displayName: z.string() }).optional().nullable(),
  updated: z.string(),
  description: z.unknown().optional(),
  comment: z
    .object({
      comments: z.array(commentEntrySchema).default([]),
    })
    .optional()
    .nullable(),
});

const issueSchema = z.object({
  key: z.string().min(1),
  fields: issueFieldsSchema,
});

const searchSchema = z.object({
  issues: z.array(issueSchema),
  nextPageToken: z.string().nullish(),
});

const transitionsSchema = z.object({
  transitions: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      to: statusSchema,
    }),
  ),
});

/** The statuses of each issue type. */
const projectStatusesSchema = z.array(z.object({ statuses: z.array(statusSchema) }));

const boardSchema = z.object({
  id: z.number().int(),
  /** `simple` is the board of a team-managed project. Private boards don't say. */
  type: z.string().optional(),
  location: z.object({ projectKey: z.string().optional() }).optional(),
});

const boardsSchema = z.object({ values: z.array(boardSchema) });

const boardConfigurationSchema = z.object({
  columnConfig: z.object({
    columns: z.array(z.object({ statuses: z.array(z.object({ id: z.string() })) })),
  }),
});

const sprintsSchema = z.object({ values: z.array(z.unknown()) });

const isMine = 'assignee = currentUser()';

export interface CreateJiraOptions {
  /** Base URL of the Jira Cloud site, without trailing slash. */
  address: string;
  /** Account email for Basic Auth. */
  email: string;
  /** API token for Basic Auth. Never logged or included in errors. */
  token: string;
  /** Optional public display URL when `address` points to a local proxy/test server. */
  siteUrl?: string | undefined;
}

export function createJira({ address, email, token, siteUrl }: CreateJiraOptions): IssueTracker {
  const baseUrl = address.replace(/\/+$/, '');
  const browseBase = (siteUrl ?? baseUrl).replace(/\/+$/, '');
  const siteHost = hostOf(browseBase);
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;

  async function send(request: {
    method?: 'GET' | 'POST';
    path: string;
    json?: unknown;
  }): Promise<IssueTrackerResult<string>> {
    const { method = 'GET', path, json } = request;
    let url = new URL(`${baseUrl}${path}`);

    try {
      for (let hop = 0; hop <= mostRedirects; hop += 1) {
        const response = await fetch(url, {
          method,
          headers: {
            Authorization: auth,
            Accept: 'application/json',
            ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(json === undefined ? {} : { body: JSON.stringify(json) }),
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        if (response.ok) return { ok: true, value: text };
        const target = response.headers.get('location');
        if (method !== 'GET' || response.status < 300 || response.status >= 400 || !target) {
          return { ok: false, problem: problemFrom(response, text, siteHost) };
        }
        const next = new URL(target, url);
        // Credentials ride on every request, so never follow redirects to another origin.
        if (next.origin !== url.origin) break;
        url = next;
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return failed('unreachable', `Jira (${siteHost}) did not answer.`);
    }
    return failed('unexpected', `Jira (${siteHost}) redirected the hub to another address.`);
  }

  async function read<Schema extends z.ZodType>(
    schema: Schema,
    request: { method?: 'GET' | 'POST'; path: string; json?: unknown },
  ): Promise<IssueTrackerResult<z.output<Schema>>> {
    const answer = await send(request);
    if (!answer.ok) return answer;
    const parsed = schema.safeParse(parseJson(answer.value));
    if (!parsed.success) {
      const where = parsed.error.issues[0]?.path.join('.') || 'the answer';
      return failed('unexpected', `Jira (${siteHost}) sent an unexpected response (${where}).`);
    }
    return { ok: true, value: parsed.data };
  }

  async function search(
    jql: string,
  ): Promise<IssueTrackerResult<{ tickets: TrackerTicket[]; complete: boolean }>> {
    const tickets: TrackerTicket[] = [];
    let nextPageToken: string | null | undefined;
    for (let page = 0; page < mostTicketPages; page += 1) {
      const answer = await read(searchSchema, {
        method: 'POST',
        path: '/rest/api/3/search/jql',
        json: {
          jql: `${jql} ORDER BY updated DESC`,
          maxResults: ticketsPerPage,
          fields: ['summary', 'status', 'priority', 'issuetype', 'project', 'assignee', 'updated'],
          ...(nextPageToken ? { nextPageToken } : {}),
        },
      });
      if (!answer.ok) return answer;
      tickets.push(...answer.value.issues.map((issue) => toTrackerTicket(issue, browseBase)));
      nextPageToken = answer.value.nextPageToken;
      if (!nextPageToken) break;
    }
    return { ok: true, value: { tickets, complete: !nextPageToken } };
  }

  /** False on boards without sprints, null when Jira doesn't say. */
  async function readHasSprints({ id, type }: Board): Promise<boolean | null> {
    if (type === 'kanban') return false;
    const sprints = await read(sprintsSchema, {
      path: `/rest/agile/1.0/board/${id}/sprint?maxResults=1`,
    });
    if (sprints.ok) return sprints.value.values.length > 0;
    return sprints.problem.kind === 'refused' ? false : null;
  }

  return {
    async whoAmI(): Promise<IssueTrackerResult<TrackerUser>> {
      const answer = await read(myselfSchema, { path: '/rest/api/3/myself' });
      if (!answer.ok) return answer;
      return {
        ok: true,
        value: {
          accountId: answer.value.accountId,
          displayName: answer.value.displayName,
          email: answer.value.emailAddress ?? null,
        },
      };
    },

    async listAssigned() {
      const [open, sprint] = await Promise.all([
        search(`${isMine} AND statusCategory != Done`),
        // A site without Jira Software has no Sprint field, and refuses this.
        search(`${isMine} AND sprint in openSprints()`),
      ]);
      if (!open.ok) return open;
      const current = sprint.ok ? sprint.value.tickets : [];
      const currentKeys = new Set(current.map(({ key }) => key));
      // By key, as most are in both, and one that changes in the meantime can move to another page.
      const tickets = new Map([...open.value.tickets, ...current].map((item) => [item.key, item]));
      return {
        ok: true,
        value: {
          tickets: [...tickets.values()].map((ticket) => ({
            ...ticket,
            inCurrentSprint: currentKeys.has(ticket.key),
          })),
          complete: open.value.complete && (!sprint.ok || sprint.value.complete),
          sprintsRead: sprint.ok,
        },
      };
    },

    async readWorkflow(projectKey: string): Promise<IssueTrackerResult<TrackerWorkflow>> {
      const project = encodeURIComponent(projectKey);
      const [issueTypes, boards] = await Promise.all([
        read(projectStatusesSchema, { path: `/rest/api/3/project/${project}/statuses` }),
        read(boardsSchema, { path: `/rest/agile/1.0/board?projectKeyOrId=${project}` }),
      ]);
      if (!issueTypes.ok) return issueTypes;
      if (!boards.ok && isPassing(boards.problem)) return boards;
      const statuses = new Map(
        issueTypes.value
          .flatMap((type) => type.statuses)
          .map((status) => [status.id, toTicketStatus(status)]),
      );
      const byCategory = [...statuses.values()].sort(
        (a, b) => categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category),
      );
      const board = boards.ok && mainBoard(boards.value.values, projectKey);
      if (!board) return { ok: true, value: { statuses: byCategory, hasSprints: null } };

      const [configuration, hasSprints] = await Promise.all([
        read(boardConfigurationSchema, { path: `/rest/agile/1.0/board/${board.id}/configuration` }),
        readHasSprints(board),
      ]);
      if (!configuration.ok) {
        if (isPassing(configuration.problem)) return configuration;
        return { ok: true, value: { statuses: byCategory, hasSprints } };
      }
      // A board can show several projects, and then has columns with statuses of the others.
      const onBoard = configuration.value.columnConfig.columns
        .flatMap((column) => column.statuses)
        .flatMap(({ id }) => statuses.get(id) ?? []);
      return {
        ok: true,
        value: { statuses: onBoard.length > 0 ? onBoard : byCategory, hasSprints },
      };
    },

    async readTicket(key: string): Promise<IssueTrackerResult<TrackerTicketDetail>> {
      const encoded = encodeURIComponent(key);
      const [issueAnswer, transitionsAnswer] = await Promise.all([
        read(issueSchema, { path: `/rest/api/3/issue/${encoded}` }),
        read(transitionsSchema, { path: `/rest/api/3/issue/${encoded}/transitions` }),
      ]);
      if (!issueAnswer.ok) return issueAnswer;
      if (!transitionsAnswer.ok) return transitionsAnswer;

      const ticket = toTrackerTicket(issueAnswer.value, browseBase);
      const comments: TrackerComment[] = (issueAnswer.value.fields.comment?.comments ?? []).map(
        (comment) => ({
          id: comment.id,
          author: comment.author?.displayName ?? 'Unknown',
          body: adfToText(comment.body),
          createdAt: normalizeJiraTimestamp(comment.created),
          updatedAt: normalizeJiraTimestamp(comment.updated ?? comment.created),
        }),
      );
      const transitions: TrackerTransition[] = transitionsAnswer.value.transitions.map((item) => ({
        id: item.id,
        name: item.name,
        toStatus: item.to.name,
        toCategory: mapStatusCategory(item.to.statusCategory?.key),
      }));

      return {
        ok: true,
        value: {
          ...ticket,
          description: adfToText(issueAnswer.value.fields.description),
          comments,
          transitions,
        },
      };
    },

    async transitionTicket(key: string, transitionId: string): Promise<IssueTrackerResult<void>> {
      const answer = await send({
        method: 'POST',
        path: `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
        json: { transition: { id: transitionId } },
      });
      if (!answer.ok) return answer;
      return { ok: true, value: undefined };
    },
  };
}

type Board = z.output<typeof boardSchema>;

const categoryOrder: readonly TicketStatusCategory[] = ['todo', 'in_progress', 'done'];
const boardTypeOrder = ['scrum', 'simple', 'kanban'];

/** The board that lives in the project before one that only shows it, then the oldest. */
function mainBoard(boards: Board[], projectKey: string): Board | undefined {
  const isElsewhere = ({ location }: Board) => Number(location?.projectKey !== projectKey);
  const typeRank = ({ type = '' }: Board) =>
    boardTypeOrder.indexOf(type) + 1 || boardTypeOrder.length + 1;
  return [...boards].sort(
    (a, b) => isElsewhere(a) - isElsewhere(b) || typeRank(a) - typeRank(b) || a.id - b.id,
  )[0];
}

/** It may work a moment later, so nothing should be concluded from it. */
function isPassing({ kind }: IssueTrackerProblem): boolean {
  return kind === 'unreachable' || kind === 'rate_limited' || kind === 'unexpected';
}

function toTicketStatus(status: z.output<typeof statusSchema>): TicketStatus {
  return { name: status.name, category: mapStatusCategory(status.statusCategory?.key) };
}

function toTrackerTicket(issue: z.output<typeof issueSchema>, browseBase: string): TrackerTicket {
  const projectKey = issue.fields.project?.key ?? issue.key.split('-')[0] ?? '';
  return {
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status.name,
    statusCategory: mapStatusCategory(issue.fields.status.statusCategory?.key),
    priority: issue.fields.priority?.name ?? null,
    issueType: issue.fields.issuetype?.name ?? null,
    projectKey,
    assignee: issue.fields.assignee?.displayName ?? null,
    updatedAt: normalizeJiraTimestamp(issue.fields.updated),
    url: `${browseBase}/browse/${encodeURIComponent(issue.key)}`,
  };
}

function mapStatusCategory(key: string | undefined): TicketStatusCategory {
  if (key === 'indeterminate') return 'in_progress';
  if (key === 'done') return 'done';
  return 'todo';
}

function problemFrom(response: Response, text: string, siteHost: string): IssueTrackerProblem {
  const { status, headers } = response;
  const detail = jiraErrorMessage(text);
  if (status === 429) {
    const seconds = Number(headers.get('retry-after') ?? Number.NaN);
    const retryAt = new Date(
      Date.now() + (Number.isFinite(seconds) ? seconds * 1_000 : 60_000),
    ).toISOString();
    return {
      kind: 'rate_limited',
      message: `Jira (${siteHost}) asked the hub to slow down.`,
      retryAt,
    };
  }
  if (status === 401) {
    return {
      kind: 'token_refused',
      message: `Jira (${siteHost}) refused the email or API token. Replace the token in Connections.`,
    };
  }
  if (status === 403) {
    return {
      kind: 'not_allowed',
      message: `Jira (${siteHost}) does not allow this with the saved token${detail ? `: ${detail}` : '.'}`,
    };
  }
  if (status === 404) {
    return {
      kind: 'not_found',
      message: `Jira (${siteHost}) could not find that ticket.`,
    };
  }
  if (status >= 500 || status === 408) {
    return {
      kind: 'unreachable',
      message: `Jira (${siteHost}) returned an error (status ${status}).`,
    };
  }
  if (status >= 400) {
    return {
      kind: 'refused',
      message: `Jira (${siteHost}) refused this${detail ? `: ${detail}` : '.'}`,
    };
  }
  return {
    kind: 'unexpected',
    message: `Jira (${siteHost}) gave an unexpected status (${status}).`,
  };
}

function jiraErrorMessage(text: string): string {
  const body = parseJson(text);
  if (typeof body !== 'object' || body === null) return '';
  if ('errorMessages' in body && Array.isArray(body.errorMessages)) {
    const first = body.errorMessages.find((item): item is string => typeof item === 'string');
    if (first) return shorten(first);
  }
  if ('errors' in body && typeof body.errors === 'object' && body.errors !== null) {
    const values = Object.values(body.errors).filter(
      (item): item is string => typeof item === 'string',
    );
    if (values.length > 0) return shorten(values.join('; '));
  }
  if ('message' in body && typeof body.message === 'string') return shorten(body.message);
  return '';
}

function shorten(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function failed(kind: IssueTrackerProblem['kind'], message: string) {
  return { ok: false, problem: { kind, message } } as const;
}
