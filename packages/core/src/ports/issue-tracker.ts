import type { TicketStatus, TicketStatusCategory } from '@eng/contracts';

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

export interface TrackerListedTicket extends TrackerTicket {
  inCurrentSprint: boolean;
}

export interface TrackerTickets {
  tickets: TrackerListedTicket[];
  /** False when there are too many to read. */
  complete: boolean;
  /** False when Jira didn't say which tickets are in a current sprint. */
  sprintsRead: boolean;
}

export interface TrackerWorkflow {
  /** In the order of the project's board, or without one by category and then as Jira lists them. */
  statuses: TicketStatus[];
  /** Null when Jira doesn't say. */
  hasSprints: boolean | null;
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

export interface IssueTracker {
  /** Verifies credentials and returns the authenticated account. */
  whoAmI(): Promise<IssueTrackerResult<TrackerUser>>;
  /** The user's open tickets, and the finished ones of current sprints. */
  listAssigned(): Promise<IssueTrackerResult<TrackerTickets>>;
  /** The statuses of a project, in the order the team works through them. */
  readWorkflow(projectKey: string): Promise<IssueTrackerResult<TrackerWorkflow>>;
  /** Reads full ticket details including description, comments and available transitions. */
  readTicket(key: string): Promise<IssueTrackerResult<TrackerTicketDetail>>;
  /** Moves a ticket using one of its available transitions. */
  transitionTicket(key: string, transitionId: string): Promise<IssueTrackerResult<void>>;
}

export type OpenIssueTracker = (connection: {
  address: string;
  email: string;
  token: string;
}) => IssueTracker;
