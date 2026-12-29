import type {
  RedmineActivity,
  RedmineIssueRef,
  RedmineProject,
  RedmineTracker,
} from '@eng/contracts';

export interface RedmineProblem {
  kind:
    | 'token_refused'
    | 'not_allowed'
    | 'not_found'
    | 'rate_limited'
    | 'unreachable'
    | 'refused'
    | 'unexpected';
  message: string;
}

export type RedmineResult<Value> =
  { ok: true; value: Value } | { ok: false; problem: RedmineProblem };

export interface RedmineUser {
  id: number;
  login: string;
  displayName: string;
}

export interface RedmineTimeEntryRecord {
  id: number;
  projectId: number;
  projectName: string;
  issueId: number | null;
  activityId: number;
  activityName: string;
  hours: number;
  comments: string;
  spentOn: string;
}

export interface CreateRedmineIssueInput {
  projectId: number;
  subject: string;
  trackerId?: number | undefined;
  description?: string | undefined;
  assignedToId?: number | undefined;
}

export interface CreateRedmineTimeEntryInput {
  issueId: number;
  spentOn: string;
  hours: number;
  activityId: number;
  comments?: string | undefined;
}

export interface RedmineClient {
  whoAmI(): Promise<RedmineResult<RedmineUser>>;
  listProjects(): Promise<RedmineResult<RedmineProject[]>>;
  listTrackers(): Promise<RedmineResult<RedmineTracker[]>>;
  listActivities(): Promise<RedmineResult<RedmineActivity[]>>;
  /** Searches Redmine issues (any status) whose subject contains `ticketKey`. */
  findIssuesBySubject(query: string): Promise<RedmineResult<RedmineIssueRef[]>>;
  readIssue(issueId: number): Promise<RedmineResult<RedmineIssueRef>>;
  createIssue(input: CreateRedmineIssueInput): Promise<RedmineResult<RedmineIssueRef>>;
  listMyTimeEntries(query?: {
    from?: string | undefined;
    to?: string | undefined;
  }): Promise<RedmineResult<RedmineTimeEntryRecord[]>>;
  createTimeEntry(
    input: CreateRedmineTimeEntryInput,
  ): Promise<RedmineResult<RedmineTimeEntryRecord>>;
}

export type OpenRedmine = (connection: { address: string; token: string }) => RedmineClient;
