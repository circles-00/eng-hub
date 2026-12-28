import type { TicketStatusCategory } from '@eng/contracts';

// Jira Cloud behind one interface. Times are ISO 8601 in UTC.

export interface IssueTrackerProblem {
  kind:
    | 'token_refused'
    | 'not_allowed'
    | 'not_found'
    | 'rate_limited'
    | 'unreachable'
    | 'refused'
    | 'unexpected';
  message: string;
  retryAt?: string;
  /** Jira can't have done what was asked, because the request never got there. */
  neverSent?: true;
}

export type IssueTrackerResult<Value> =
  { ok: true; value: Value } | { ok: false; problem: IssueTrackerProblem };

export interface TrackerUser {
  accountId: string;
  displayName: string;
  email: string | null;
}

export interface TrackerTicket {
  key: string;
  summary: string;
  status: string;
  statusCategory: TicketStatusCategory;
  priority: string | null;
  issueType: string | null;
  projectKey: string;
  assignee: string | null;
  updatedAt: string;
  url: string;
}

export interface TrackerComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrackerTransition {
  id: string;
  name: string;
  toStatus: string;
  toCategory: TicketStatusCategory;
}

export interface TrackerTicketDetail extends TrackerTicket {
  description: string;
  comments: TrackerComment[];
  transitions: TrackerTransition[];
}

export interface WorklogInput {
  /** ISO 8601 UTC timestamp. */
  startedAt: string;
  /** Whole seconds >= 60. */
  timeSpentSeconds: number;
  comment: string;
}

export interface TrackerWorklog {
  id: string;
  startedAt: string;
  timeSpentSeconds: number;
  comment: string;
}

/** Null when it isn't ours. */
export type MarkedWorklog = TrackerWorklog & { marker: string | null };

export interface IssueTracker {
  /** Verifies credentials and returns the authenticated account. */
  whoAmI(): Promise<IssueTrackerResult<TrackerUser>>;
  /** Assigned open tickets for the current user. Not `complete` when there are too many to read. */
  listAssigned(): Promise<IssueTrackerResult<{ tickets: TrackerTicket[]; complete: boolean }>>;
  /** Reads full ticket details including description, comments and available transitions. */
  readTicket(key: string): Promise<IssueTrackerResult<TrackerTicketDetail>>;
  /** Moves a ticket using one of its available transitions. */
  transitionTicket(key: string, transitionId: string): Promise<IssueTrackerResult<void>>;
  /** Creates a worklog entry on a ticket. `listWorklogs` shows the marker with it. */
  addWorklog(
    key: string,
    input: WorklogInput,
    marker: string,
  ): Promise<IssueTrackerResult<TrackerWorklog>>;
  /** Every worklog on a ticket that the user may see. */
  listWorklogs(key: string): Promise<IssueTrackerResult<MarkedWorklog[]>>;
  /** Updates an existing worklog entry on a ticket without creating a duplicate. */
  updateWorklog(
    key: string,
    worklogId: string,
    input: WorklogInput,
  ): Promise<IssueTrackerResult<TrackerWorklog>>;
}

export type OpenIssueTracker = (connection: {
  address: string;
  email: string;
  token: string;
}) => IssueTracker;
