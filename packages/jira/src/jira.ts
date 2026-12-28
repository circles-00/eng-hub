import type { TicketStatusCategory } from '@eng/contracts';
import type {
  IssueTracker,
  IssueTrackerProblem,
  IssueTrackerResult,
  MarkedWorklog,
  TrackerComment,
  TrackerTicket,
  TrackerTicketDetail,
  TrackerTransition,
  TrackerUser,
  TrackerWorklog,
  WorklogInput,
} from '@eng/core';
import { z } from 'zod';
import { adfToText, formatJiraTimestamp, normalizeJiraTimestamp, textToAdf } from './adf';

const timeoutMs = 25_000;
const mostRedirects = 3;
const ticketsPerPage = 100;
const mostTicketPages = 10;
/** The property of a worklog that says which of the hub's tries made it. */
const markerKey = 'eng-system';

const myselfSchema = z.object({
  accountId: z.string().min(1),
  displayName: z.string().min(1),
  emailAddress: z.string().optional().nullable(),
});

const statusSchema = z.object({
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

const worklogSchema = z.object({
  id: z.string().min(1),
  started: z.string(),
  timeSpentSeconds: z.number().int().min(0),
  comment: z.unknown().optional(),
  properties: z.array(z.object({ key: z.string(), value: z.unknown() })).default([]),
});

const worklogPageSchema = z.object({
  total: z.number().int(),
  maxResults: z.number().int(),
  worklogs: z.array(worklogSchema),
});

const markerSchema = z.object({ attempt: z.string() });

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
    method?: 'GET' | 'POST' | 'PUT';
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
      const problem = failed('unreachable', `Jira (${siteHost}) did not answer.`).problem;
      return {
        ok: false,
        problem: isBeforeSending(error) ? { ...problem, neverSent: true } : problem,
      };
    }
    return failed('unexpected', `Jira (${siteHost}) redirected the hub to another address.`);
  }

  async function read<Schema extends z.ZodType>(
    schema: Schema,
    request: { method?: 'GET' | 'POST' | 'PUT'; path: string; json?: unknown },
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
      const tickets = new Map<string, TrackerTicket>();
      let nextPageToken: string | null | undefined;
      for (let page = 0; page < mostTicketPages; page += 1) {
        const answer = await read(searchSchema, {
          method: 'POST',
          path: '/rest/api/3/search/jql',
          json: {
            jql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
            maxResults: ticketsPerPage,
            fields: [
              'summary',
              'status',
              'priority',
              'issuetype',
              'project',
              'assignee',
              'updated',
            ],
            ...(nextPageToken ? { nextPageToken } : {}),
          },
        });
        if (!answer.ok) return answer;
        // One that changes in the meantime can move to another page.
        for (const issue of answer.value.issues) {
          tickets.set(issue.key, toTrackerTicket(issue, browseBase));
        }
        nextPageToken = answer.value.nextPageToken;
        if (!nextPageToken) break;
      }
      return { ok: true, value: { tickets: [...tickets.values()], complete: !nextPageToken } };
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

    async addWorklog(
      key: string,
      input: WorklogInput,
      marker: string,
    ): Promise<IssueTrackerResult<TrackerWorklog>> {
      const answer = await read(worklogSchema, {
        method: 'POST',
        path: `/rest/api/3/issue/${encodeURIComponent(key)}/worklog`,
        json: {
          started: formatJiraTimestamp(input.startedAt),
          timeSpentSeconds: input.timeSpentSeconds,
          ...(input.comment.trim() ? { comment: textToAdf(input.comment) } : {}),
          properties: [{ key: markerKey, value: { attempt: marker } }],
        },
      });
      if (!answer.ok) return answer;
      return { ok: true, value: toTrackerWorklog(answer.value) };
    },

    async listWorklogs(key: string): Promise<IssueTrackerResult<MarkedWorklog[]>> {
      const worklogs: MarkedWorklog[] = [];
      for (;;) {
        const answer = await read(worklogPageSchema, {
          path: `/rest/api/3/issue/${encodeURIComponent(key)}/worklog?expand=properties&startAt=${worklogs.length}`,
        });
        if (!answer.ok) return answer;
        for (const worklog of answer.value.worklogs) {
          const property = worklog.properties.find((item) => item.key === markerKey);
          const marker = markerSchema.safeParse(property?.value);
          worklogs.push({
            ...toTrackerWorklog(worklog),
            marker: marker.success ? marker.data.attempt : null,
          });
        }
        const { total, maxResults, worklogs: page } = answer.value;
        if (page.length === 0 || (worklogs.length >= total && page.length < maxResults)) {
          return { ok: true, value: worklogs };
        }
      }
    },

    async updateWorklog(
      key: string,
      worklogId: string,
      input: WorklogInput,
    ): Promise<IssueTrackerResult<TrackerWorklog>> {
      const answer = await read(worklogSchema, {
        method: 'PUT',
        path: `/rest/api/3/issue/${encodeURIComponent(key)}/worklog/${encodeURIComponent(worklogId)}`,
        json: {
          started: formatJiraTimestamp(input.startedAt),
          timeSpentSeconds: input.timeSpentSeconds,
          // Left out, Jira would keep the comment it has.
          comment: textToAdf(input.comment),
        },
      });
      if (!answer.ok) return answer;
      return { ok: true, value: toTrackerWorklog(answer.value) };
    },
  };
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

function toTrackerWorklog(worklog: z.output<typeof worklogSchema>): TrackerWorklog {
  return {
    id: worklog.id,
    startedAt: normalizeJiraTimestamp(worklog.started),
    timeSpentSeconds: worklog.timeSpentSeconds,
    comment: adfToText(worklog.comment),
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
      message: `Jira (${siteHost}) could not find that ticket or worklog.`,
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

/** What Bun calls it when it could not connect or found no such host. */
function isBeforeSending(error: Error): boolean {
  const code = 'code' in error ? error.code : undefined;
  return code === 'ConnectionRefused';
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
