import type {
  RedmineActivity,
  RedmineIssueRef,
  RedmineProject,
  RedmineTracker,
} from '@eng/contracts';
import type {
  CreateRedmineIssueInput,
  CreateRedmineTimeEntryInput,
  OpenRedmine,
  RedmineClient,
  RedmineProblem,
  RedmineResult,
  RedmineTimeEntryRecord,
  RedmineUser,
} from '@eng/core';
import { z } from 'zod';

const requestTimeoutMs = 20_000;
const pageSize = 100;
const maxPages = 10;

const idNameSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

const currentUserResponseSchema = z.object({
  user: z.object({
    id: z.number().int(),
    login: z.string().optional().default(''),
    firstname: z.string().optional().default(''),
    lastname: z.string().optional().default(''),
  }),
});

const projectsResponseSchema = z.object({
  projects: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      identifier: z.string(),
    }),
  ),
});

const trackersResponseSchema = z.object({
  trackers: z.array(idNameSchema),
});

const activitiesResponseSchema = z.object({
  time_entry_activities: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      is_default: z.boolean().optional().default(false),
      active: z.boolean().optional().default(true),
    }),
  ),
});

const issueSchema = z.object({
  id: z.number().int(),
  subject: z.string(),
  project: idNameSchema,
  status: z.object({
    id: z.number().int(),
    name: z.string(),
    is_closed: z.boolean().optional().default(false),
  }),
});

const issuesResponseSchema = z.object({
  issues: z.array(issueSchema),
});

const singleIssueResponseSchema = z.object({
  issue: issueSchema,
});

const timeEntrySchema = z.object({
  id: z.number().int(),
  project: idNameSchema,
  issue: z.object({ id: z.number().int() }).optional(),
  activity: idNameSchema,
  hours: z.number(),
  comments: z.string().nullable().optional().default(''),
  spent_on: z.string(),
});

const timeEntriesResponseSchema = z.object({
  time_entries: z.array(timeEntrySchema),
  total_count: z.number().int().optional(),
  offset: z.number().int().optional(),
  limit: z.number().int().optional(),
});

const singleTimeEntryResponseSchema = z.object({
  time_entry: timeEntrySchema,
});

const redmineErrorsSchema = z.object({
  errors: z.array(z.string()),
});

export interface RedmineClientOptions {
  fetch?: typeof globalThis.fetch;
}

export function createRedmineClient(options: RedmineClientOptions = {}): OpenRedmine {
  const fetchFn = options.fetch ?? globalThis.fetch;

  return ({ address, token }): RedmineClient => {
    const baseUrl = address.replace(/\/+$/, '');

    function issueUrl(id: number): string {
      return `${baseUrl}/issues/${id}`;
    }

    function mapIssue(raw: z.infer<typeof issueSchema>): RedmineIssueRef {
      return {
        id: raw.id,
        subject: raw.subject,
        url: issueUrl(raw.id),
        projectId: raw.project.id,
        projectName: raw.project.name,
        status: raw.status.name,
        isClosed: raw.status.is_closed,
      };
    }

    function mapTimeEntry(raw: z.infer<typeof timeEntrySchema>): RedmineTimeEntryRecord {
      return {
        id: raw.id,
        projectId: raw.project.id,
        projectName: raw.project.name,
        issueId: raw.issue?.id ?? null,
        activityId: raw.activity.id,
        activityName: raw.activity.name,
        hours: raw.hours,
        comments: raw.comments ?? '',
        spentOn: raw.spent_on,
      };
    }

    async function request<Schema extends z.ZodType>(
      method: 'GET' | 'POST',
      path: string,
      schema: Schema,
      body?: unknown,
    ): Promise<RedmineResult<z.infer<Schema>>> {
      let response: Response;
      try {
        response = await fetchFn(`${baseUrl}${path}`, {
          method,
          headers: {
            'X-Redmine-API-Key': token,
            Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
      } catch {
        return fail('unreachable', `Could not reach Redmine at ${baseUrl}.`);
      }

      if (!response.ok) {
        return failHttp(response);
      }

      let data: unknown;
      try {
        data = await response.json();
      } catch {
        return fail('unexpected', 'Redmine returned a response that was not JSON.');
      }

      const parsed = schema.safeParse(data);
      if (!parsed.success) {
        return fail('unexpected', 'Redmine returned an unexpected response shape.');
      }
      return { ok: true, value: parsed.data };
    }

    async function failHttp(response: Response): Promise<RedmineResult<never>> {
      if (response.status === 401) {
        return fail('token_refused', 'Redmine refused this API key. Check or replace it.');
      }
      if (response.status === 403) {
        return fail('not_allowed', 'This Redmine account is not allowed to do that.');
      }
      if (response.status === 404) {
        return fail('not_found', 'Not found in Redmine.');
      }
      if (response.status === 429) {
        return fail('rate_limited', 'Redmine asked to slow down. Try again shortly.');
      }
      if (response.status === 422) {
        const text = await response.text().catch(() => '');
        try {
          const parsed = redmineErrorsSchema.safeParse(JSON.parse(text));
          if (parsed.success && parsed.data.errors.length > 0) {
            return fail('refused', `Redmine refused: ${parsed.data.errors.join('; ')}`);
          }
        } catch {
          // fall through
        }
        return fail('refused', 'Redmine refused the request.');
      }
      return fail('unexpected', `Redmine answered with HTTP ${response.status}.`);
    }

    return {
      async whoAmI(): Promise<RedmineResult<RedmineUser>> {
        const res = await request('GET', '/users/current.json', currentUserResponseSchema);
        if (!res.ok) return res;
        const { id, login, firstname, lastname } = res.value.user;
        const full = `${firstname} ${lastname}`.trim();
        return {
          ok: true,
          value: {
            id,
            login,
            displayName: full || login || `User #${id}`,
          },
        };
      },

      async listProjects(): Promise<RedmineResult<RedmineProject[]>> {
        const res = await request('GET', '/projects.json?limit=100', projectsResponseSchema);
        if (!res.ok) return res;
        return { ok: true, value: res.value.projects };
      },

      async listTrackers(): Promise<RedmineResult<RedmineTracker[]>> {
        const res = await request('GET', '/trackers.json', trackersResponseSchema);
        if (!res.ok) return res;
        return { ok: true, value: res.value.trackers };
      },

      async listActivities(): Promise<RedmineResult<RedmineActivity[]>> {
        const res = await request(
          'GET',
          '/enumerations/time_entry_activities.json',
          activitiesResponseSchema,
        );
        if (!res.ok) return res;
        return {
          ok: true,
          value: res.value.time_entry_activities
            .filter((activity) => activity.active)
            .map(({ id, name, is_default }) => ({ id, name, isDefault: is_default })),
        };
      },

      async findIssuesBySubject(query: string): Promise<RedmineResult<RedmineIssueRef[]>> {
        const params = new URLSearchParams({
          status_id: '*',
          subject: `~${query}`,
          limit: '100',
        });
        const res = await request('GET', `/issues.json?${params.toString()}`, issuesResponseSchema);
        if (!res.ok) return res;
        return { ok: true, value: res.value.issues.map(mapIssue) };
      },

      async readIssue(issueId: number): Promise<RedmineResult<RedmineIssueRef>> {
        const res = await request('GET', `/issues/${issueId}.json`, singleIssueResponseSchema);
        if (!res.ok) return res;
        return { ok: true, value: mapIssue(res.value.issue) };
      },

      async createIssue(input: CreateRedmineIssueInput): Promise<RedmineResult<RedmineIssueRef>> {
        const payload = {
          issue: {
            project_id: input.projectId,
            subject: input.subject,
            ...(input.trackerId !== undefined ? { tracker_id: input.trackerId } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.assignedToId !== undefined ? { assigned_to_id: input.assignedToId } : {}),
          },
        };
        const res = await request('POST', '/issues.json', singleIssueResponseSchema, payload);
        if (!res.ok) return res;
        return { ok: true, value: mapIssue(res.value.issue) };
      },

      async listMyTimeEntries(query?: {
        from?: string | undefined;
        to?: string | undefined;
      }): Promise<RedmineResult<RedmineTimeEntryRecord[]>> {
        const all: RedmineTimeEntryRecord[] = [];
        for (let page = 0; page < maxPages; page += 1) {
          const offset = page * pageSize;
          const params = new URLSearchParams({
            user_id: 'me',
            limit: String(pageSize),
            offset: String(offset),
          });
          if (query?.from) params.set('from', query.from);
          if (query?.to) params.set('to', query.to);

          const res = await request(
            'GET',
            `/time_entries.json?${params.toString()}`,
            timeEntriesResponseSchema,
          );
          if (!res.ok) return res;
          const batch = res.value.time_entries.map(mapTimeEntry);
          all.push(...batch);
          const total = res.value.total_count;
          if (batch.length < pageSize || (total !== undefined && all.length >= total)) {
            break;
          }
        }
        return { ok: true, value: all };
      },

      async createTimeEntry(
        input: CreateRedmineTimeEntryInput,
      ): Promise<RedmineResult<RedmineTimeEntryRecord>> {
        const payload = {
          time_entry: {
            issue_id: input.issueId,
            spent_on: input.spentOn,
            hours: input.hours,
            activity_id: input.activityId,
            comments: input.comments ?? '',
          },
        };
        const res = await request(
          'POST',
          '/time_entries.json',
          singleTimeEntryResponseSchema,
          payload,
        );
        if (!res.ok) return res;
        return { ok: true, value: mapTimeEntry(res.value.time_entry) };
      },
    };
  };
}

function fail(kind: RedmineProblem['kind'], message: string): RedmineResult<never> {
  return { ok: false, problem: { kind, message } };
}
