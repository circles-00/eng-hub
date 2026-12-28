import type { TicketStatusCategory } from '@eng/contracts';

export interface WorldJiraComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  updatedAt: string;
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
  sprint: 'active' | 'future' | null;
}

export interface WorldJiraStatus {
  name: string;
  category: TicketStatusCategory;
}

export interface WorldJiraBoard {
  id: number;
  type: 'scrum' | 'kanban' | 'simple';
  /** Where it lives. */
  projectKey: string;
  /** Other projects that it shows too. */
  alsoShows?: string[];
  columns: { name: string; statuses: string[] }[];
  /** Jira refuses to list the sprints of a board that doesn't have the feature. */
  sprints: 'none' | 'some' | 'unsupported';
}

export type JiraOutage = 'token_refused' | 'rate_limited' | 'down' | 'bad_json';

export interface JiraWorld {
  siteUrl: string;
  user: { accountId: string; displayName: string; email: string };
  tickets: Map<string, WorldJiraTicket>;
  /** By project key, in the order Jira lists them. Others have the usual ones. */
  statuses: Map<string, WorldJiraStatus[]>;
  boards: WorldJiraBoard[];
  /** `forbidden` for an account without a Jira Software licence, `down` for one that fails. */
  boardAccess: 'allowed' | 'forbidden' | 'down';
  /** False on a site without Jira Software. */
  hasSprintField: boolean;
  /** How long only the answers about boards take. Only over HTTP. */
  boardDelayMs: number;
  outage: JiraOutage | undefined;
  /** How long every answer takes. Only over HTTP. */
  delayMs: number;
  requests: number;
}

const defaultTransitions: WorldJiraTransition[] = [
  { id: '11', name: 'To Do', toStatus: 'To Do', toCategory: 'todo' },
  { id: '21', name: 'In Progress', toStatus: 'In Progress', toCategory: 'in_progress' },
  { id: '31', name: 'In Review', toStatus: 'In Review', toCategory: 'in_progress' },
  { id: '41', name: 'Done', toStatus: 'Done', toCategory: 'done' },
];

/** Not in the order of any board. */
const usualStatuses: WorldJiraStatus[] = [
  { name: 'Done', category: 'done' },
  { name: 'In Review', category: 'in_progress' },
  { name: 'In Progress', category: 'in_progress' },
  { name: 'To Do', category: 'todo' },
];

export const worldStatuses = (world: JiraWorld, projectKey: string): WorldJiraStatus[] =>
  world.statuses.get(projectKey) ?? usualStatuses;

export const worldBoards = (world: JiraWorld, projectKey: string): WorldJiraBoard[] =>
  world.boards.filter(
    (board) => board.projectKey === projectKey || board.alsoShows?.includes(projectKey),
  );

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
    statuses: new Map(),
    boards: [],
    boardAccess: 'allowed',
    hasSprintField: true,
    boardDelayMs: 0,
    outage: undefined,
    delayMs: 0,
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
    sprint: overrides.sprint ?? null,
  };
  world.tickets.set(ticket.key, ticket);
  return ticket;
}
