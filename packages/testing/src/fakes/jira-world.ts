import type { TicketStatusCategory } from '@eng/contracts';

export interface WorldJiraComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorldJiraWorklog {
  id: string;
  startedAt: string;
  timeSpentSeconds: number;
  comment: string;
  /** What the hub marked it with. Null for one that someone made in Jira itself. */
  marker: string | null;
}

export interface WorldJiraTransition {
  id: string;
  name: string;
  toStatus: string;
  toCategory: TicketStatusCategory;
}

export interface WorldJiraTicket {
  key: string;
  summary: string;
  status: string;
  statusCategory: TicketStatusCategory;
  priority: string | null;
  issueType: string | null;
  projectKey: string;
  assignee: string | null;
  assignedToMe: boolean;
  updatedAt: string;
  description: string;
  comments: WorldJiraComment[];
  transitions: WorldJiraTransition[];
  worklogs: WorldJiraWorklog[];
}

export type JiraOutage = 'token_refused' | 'rate_limited' | 'down' | 'bad_json';

export interface JiraWorld {
  siteUrl: string;
  user: { accountId: string; displayName: string; email: string };
  tickets: Map<string, WorldJiraTicket>;
  outage: JiraOutage | undefined;
  /** Optional ticket key for which adding/updating a worklog fails with 500 (tests partial failure). */
  failWorklogForKey: string | undefined;
  /** Worklogs on this ticket are saved, but the answer is a gateway that gave up (504). */
  loseAnswerForKey: string | undefined;
  /** How long every answer takes. Only over HTTP. */
  delayMs: number;
  nextWorklogId: number;
  requests: number;
}

const defaultTransitions: WorldJiraTransition[] = [
  { id: '11', name: 'To Do', toStatus: 'To Do', toCategory: 'todo' },
  { id: '21', name: 'In Progress', toStatus: 'In Progress', toCategory: 'in_progress' },
  { id: '31', name: 'In Review', toStatus: 'In Review', toCategory: 'in_progress' },
  { id: '41', name: 'Done', toStatus: 'Done', toCategory: 'done' },
];

export function createJiraWorld(
  overrides: Partial<Pick<JiraWorld, 'siteUrl' | 'user'>> = {},
): JiraWorld {
  return {
    siteUrl: overrides.siteUrl ?? 'https://acme.atlassian.net',
    user: overrides.user ?? {
      accountId: 'acc-sam-1',
      displayName: 'Sam Rivera',
      email: 'sam@acme.com',
    },
    tickets: new Map(),
    outage: undefined,
    failWorklogForKey: undefined,
    loseAnswerForKey: undefined,
    delayMs: 0,
    nextWorklogId: 1000,
    requests: 0,
  };
}

export function addWorldTicket(
  world: JiraWorld,
  overrides: Partial<WorldJiraTicket> & { key: string; summary: string },
): WorldJiraTicket {
  const projectKey = overrides.projectKey ?? overrides.key.split('-')[0] ?? 'WEB';
  const status = overrides.status ?? 'In Progress';
  const statusCategory = overrides.statusCategory ?? 'in_progress';
  const ticket: WorldJiraTicket = {
    key: overrides.key,
    summary: overrides.summary,
    status,
    statusCategory,
    priority: overrides.priority === undefined ? 'Medium' : overrides.priority,
    issueType: overrides.issueType === undefined ? 'Story' : overrides.issueType,
    projectKey,
    assignee: overrides.assignee === undefined ? world.user.displayName : overrides.assignee,
    assignedToMe: overrides.assignedToMe ?? true,
    updatedAt: overrides.updatedAt ?? '2026-01-05T09:00:00.000Z',
    description: overrides.description ?? 'Implement the requested change.',
    comments: overrides.comments ?? [],
    transitions:
      overrides.transitions ?? defaultTransitions.map((transition) => ({ ...transition })),
    worklogs: overrides.worklogs ?? [],
  };
  world.tickets.set(ticket.key, ticket);
  return ticket;
}

export function nextWorklogId(world: JiraWorld): string {
  world.nextWorklogId += 1;
  return String(world.nextWorklogId);
}
