import { z } from 'zod';
import { agentStateSchema, agentToolSchema } from './agents';
import { todayCalendarEventSchema } from './calendars';
import { doneSchema } from './done';
import { forgeNameSchema } from './forges';
import type { RouteContract } from './route';
import { ticketKeySchema } from './tickets';
import { userQuestionSchema } from './user-questions';
import { workspaceColours } from './workspaces';

export const ticketStatusCategorySchema = z.enum(['todo', 'in_progress', 'done']);

export type TicketStatusCategory = z.infer<typeof ticketStatusCategorySchema>;

export const dayNoteKindSchema = z.enum(['blocker', 'risk', 'waiting_on']);

export type DayNoteKind = z.infer<typeof dayNoteKindSchema>;

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD for a date.');

export const timeZoneSchema = z.string().trim().min(1).max(100);

export const dayNoteTextSchema = z
  .string()
  .trim()
  .min(1, 'Write what is going on.')
  .max(500, 'Use at most 500 characters.');

export const dayNotePersonSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(120, 'Use at most 120 characters.');

export const timeCommentSchema = z.string().trim().max(2000, 'Use at most 2000 characters.');

const dayNoteSchema = z.object({
  id: z.string(),
  kind: dayNoteKindSchema,
  text: z.string(),
  ticketKey: z.string().nullable(),
  person: z.string().nullable(),
  followUpDate: z.string().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export type DayNote = z.infer<typeof dayNoteSchema>;

const daySpentSchema = z.object({
  kind: z.literal('day'),
  day: z.iso.date('Choose a day.'),
  seconds: z
    .number()
    .int()
    .min(60, 'Enter at least 1 minute.')
    .max(86_400, 'Enter at most 24 hours for one day.'),
});

/** Between two moments, or an amount of time on a calendar day when nobody said when it began. */
const timeSpentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('clock'),
    startedAt: z.iso.datetime(),
    /** Null while its timer runs. */
    endedAt: z.iso.datetime().nullable(),
  }),
  daySpentSchema,
]);

export type TimeSpent = z.infer<typeof timeSpentSchema>;

const timeSpentInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('clock'),
    startedAt: z.iso.datetime({ offset: true }),
    /** Null leaves a running entry running. */
    endedAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  daySpentSchema,
]);

const redmineEntrySyncSchema = z.object({
  connectionId: z.string(),
  issueId: z.number().int().positive(),
  issueUrl: z.string(),
  timeEntryId: z.number().int().positive(),
  syncedAt: z.iso.datetime(),
});

export type RedmineEntrySync = z.infer<typeof redmineEntrySyncSchema>;

const timeEntrySchema = z.object({
  id: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  spent: timeSpentSchema,
  comment: z.string(),
  /** Which Jira site the ticket is on, when that is known. */
  connectionId: z.string().nullable(),
  /** Present once pushed to or pulled from Redmine. Synced entries are immutable. */
  redmine: redmineEntrySyncSchema.nullable().optional(),
});

export type TimeEntry = z.infer<typeof timeEntrySchema>;

const runningTimerSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string(),
  entryId: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  /** Which Jira site the ticket is on, when that is known. */
  connectionId: z.string().nullable(),
  startedAt: z.iso.datetime(),
});

export type RunningTimer = z.infer<typeof runningTimerSchema>;

const stoppedTimerNoticeSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string(),
  /** Null when its workspace can't be opened now. It is stopped as soon as that can be. */
  entry: z.object({ ticketKey: z.string(), durationSeconds: z.number().int().min(0) }).nullable(),
});

export type StoppedTimerNotice = z.infer<typeof stoppedTimerNoticeSchema>;

const ticketSummarySchema = z.object({
  key: z.string(),
  summary: z.string(),
  status: z.string(),
  statusCategory: ticketStatusCategorySchema,
  priority: z.string().nullable(),
  issueType: z.string().nullable(),
  projectKey: z.string(),
  projectName: z.string().nullable(),
  projectId: z.string().nullable(),
  assignee: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  url: z.string(),
  trackedSeconds: z.number().int().min(0),
  connectionId: z.string(),
  site: z.string(),
});

export type TicketSummary = z.infer<typeof ticketSummarySchema>;

const listedTicketSchema = ticketSummarySchema.extend({ inCurrentSprint: z.boolean() });

export type ListedTicket = z.infer<typeof listedTicketSchema>;

const ticketStatusSchema = z.object({ name: z.string(), category: ticketStatusCategorySchema });

export type TicketStatus = z.infer<typeof ticketStatusSchema>;

const projectWorkflowSchema = z.object({
  projectKey: z.string(),
  /** In the order of the team's board. Empty when Jira didn't say. */
  statuses: z.array(ticketStatusSchema),
  /** Null when Jira didn't say. */
  hasSprints: z.boolean().nullable(),
});

export type ProjectWorkflow = z.infer<typeof projectWorkflowSchema>;

const ticketCommentSchema = z.object({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type TicketComment = z.infer<typeof ticketCommentSchema>;

const ticketTransitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  toStatus: z.string(),
  toCategory: ticketStatusCategorySchema,
});

export type TicketTransition = z.infer<typeof ticketTransitionSchema>;

const linkedChangeSchema = z.object({
  id: z.string(),
  repository: z.string(),
  number: z.number().int().min(1),
  title: z.string(),
  author: z.string(),
  service: forgeNameSchema,
  url: z.string(),
  checks: z.enum(['passed', 'failed', 'running', 'none', 'unknown']),
});

export type LinkedChange = z.infer<typeof linkedChangeSchema>;

const linkedAgentSchema = z.object({
  id: z.string(),
  title: z.string(),
  state: agentStateSchema,
});

export type LinkedAgent = z.infer<typeof linkedAgentSchema>;

const ticketDetailSchema = ticketSummarySchema.extend({
  description: z.string(),
  comments: z.array(ticketCommentSchema),
  transitions: z.array(ticketTransitionSchema),
});

export type TicketDetail = z.infer<typeof ticketDetailSchema>;

const ticketRecordSchema = z.object({
  /** As it was when time was last tracked on it. */
  summary: z.string().nullable(),
  projectName: z.string().nullable(),
  trackedSeconds: z.number().int().min(0),
  linkedChanges: z.array(linkedChangeSchema),
  linkedAgents: z.array(linkedAgentSchema),
  timeEntries: z.array(timeEntrySchema),
  notes: z.array(dayNoteSchema),
});

export type TicketRecord = z.infer<typeof ticketRecordSchema>;

const timeTotalGroupSchema = z.object({
  key: z.string(),
  label: z.string(),
  seconds: z.number().int().min(0),
});

export type TimeTotalGroup = z.infer<typeof timeTotalGroupSchema>;

const timeTotalsBucketSchema = z.object({
  byTicket: z.array(timeTotalGroupSchema),
  byProject: z.array(timeTotalGroupSchema),
  totalSeconds: z.number().int().min(0),
});

export type TimeTotalsBucket = z.infer<typeof timeTotalsBucketSchema>;

const timeSummarySchema = z.object({
  date: isoDateSchema,
  weekStart: isoDateSchema,
  weekEnd: isoDateSchema,
  /** `YYYY-MM` of the selected day. */
  month: z.string(),
  timeZone: z.string(),
  /** Those with time in the day or week, newest first. */
  dayEntries: z.array(timeEntrySchema),
  weekEntries: z.array(timeEntrySchema),
  /** All non-running entries across all time not yet synced to Redmine, newest first. */
  unsyncedEntries: z.array(timeEntrySchema),
  unsyncedSeconds: z.number().int().min(0),
  running: runningTimerSchema.nullable(),
  dayTotals: timeTotalsBucketSchema,
  weekTotals: timeTotalsBucketSchema,
  /** Total logged seconds in the calendar month of `date`. */
  monthTotalSeconds: z.number().int().min(0),
  /** Number of days in the calendar month meeting the daily logged target (default 4h). */
  monthLoggedDays: z.number().int().min(0),
});

export type TimeSummary = z.infer<typeof timeSummarySchema>;

const todayReviewItemSchema = z.object({
  id: z.string(),
  repository: z.string(),
  number: z.number().int().min(1),
  title: z.string(),
  author: z.string(),
  service: forgeNameSchema,
  updatedAt: z.iso.datetime(),
  requestedAt: z.iso.datetime().nullable(),
  reviewState: z.enum(['new', 'updated', 'waiting']),
  checks: z.enum(['passed', 'failed', 'running', 'none', 'unknown']),
});

export type TodayReviewItem = z.infer<typeof todayReviewItemSchema>;

const todayAgentItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  state: agentStateSchema,
  why: z.string(),
});

export const todayMyChangeAttentionSchema = z.enum([
  'changes_requested',
  'new_comments',
  'conflicts',
  'checks_failed',
  'ai_findings',
  'ready',
]);

export type TodayMyChangeAttention = z.infer<typeof todayMyChangeAttentionSchema>;

const todayMyChangeCommentSchema = z.object({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  url: z.string().nullable(),
});

export type TodayMyChangeComment = z.infer<typeof todayMyChangeCommentSchema>;

const todayMyChangeItemSchema = z.object({
  id: z.string(),
  repository: z.string(),
  number: z.number().int().min(1),
  title: z.string(),
  service: forgeNameSchema,
  url: z.string(),
  updatedAt: z.iso.datetime(),
  checks: z.enum(['passed', 'failed', 'running', 'none', 'unknown']),
  conflicts: z.boolean(),
  changesRequested: z.boolean(),
  commentsCount: z.number().int().nonnegative(),
  unreadCommentsCount: z.number().int().nonnegative(),
  unresolvedThreadIds: z.array(z.string()),
  latestComments: z.array(todayMyChangeCommentSchema),
  aiFindingsCount: z.number().int().nonnegative(),
  attention: z.array(todayMyChangeAttentionSchema),
});

export type TodayMyChangeItem = z.infer<typeof todayMyChangeItemSchema>;

const todayActiveAgentSchema = z.object({
  id: z.string(),
  title: z.string(),
  state: agentStateSchema,
  tool: agentToolSchema,
  device: z.string(),
  repository: z.string().nullable(),
  folder: z.string().nullable(),
  doing: z.string().nullable(),
  changedAt: z.iso.datetime(),
});

export type TodayActiveAgent = z.infer<typeof todayActiveAgentSchema>;

const todayScheduleSchema = z.object({
  calendarsCount: z.number().int().nonnegative(),
  lastSyncedAt: z.iso.datetime().nullable(),
  syncProblem: z.string().nullable(),
  events: z.array(todayCalendarEventSchema),
});

export type TodaySchedule = z.infer<typeof todayScheduleSchema>;

const todayResponseSchema = z.object({
  date: isoDateSchema,
  needsYou: z.object({
    agents: z.array(todayAgentItemSchema),
    questions: z.array(userQuestionSchema),
    followUpsDue: z.array(dayNoteSchema),
    blockers: z.array(dayNoteSchema),
  }),
  runningTimer: runningTimerSchema.nullable(),
  todayLoggedSeconds: z.number().int().nonnegative(),
  reviewsAwaiting: z.array(todayReviewItemSchema),
  myChangesActivity: z.array(todayMyChangeItemSchema),
  allMyChangesCount: z.number().int().nonnegative(),
  activeAgents: z.array(todayActiveAgentSchema),
  schedule: todayScheduleSchema,
  forgeSources: z.array(
    z.object({
      connectionId: z.string(),
      label: z.string(),
      problem: z.string().nullable(),
    }),
  ),
  openNotes: z.array(dayNoteSchema),
});

export type TodayResponse = z.infer<typeof todayResponseSchema>;

const allWorkspacesTodayItemSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string(),
  workspaceColour: z.enum(workspaceColours),
  damaged: z.boolean(),
  counts: z.object({
    needsYou: z.number().int().min(0),
    blockers: z.number().int().min(0),
    followUpsDue: z.number().int().min(0),
    reviewsAwaiting: z.number().int().min(0),
    timerRunning: z.boolean(),
  }),
  titles: z.object({
    needsYou: z.array(z.string()),
    reviewsAwaiting: z.array(z.string()),
    timerTicket: z.string().nullable(),
  }),
  problem: z.string().nullable(),
});

export type AllWorkspacesTodayItem = z.infer<typeof allWorkspacesTodayItemSchema>;

const allWorkspacesTodayResponseSchema = z.object({
  date: isoDateSchema,
  workspaces: z.array(allWorkspacesTodayItemSchema),
});

export type AllWorkspacesTodayResponse = z.infer<typeof allWorkspacesTodayResponseSchema>;

// Hub-level routes (global single timer + optional read-only All Workspaces Today).

export const readRunningTimerRoute = {
  method: 'GET',
  path: '/api/timer',
  response: z.object({ timer: runningTimerSchema.nullable() }),
} as const satisfies RouteContract;

export const stopRunningTimerRoute = {
  method: 'POST',
  path: '/api/timer/stop',
  response: z.object({ stopped: stoppedTimerNoticeSchema.nullable() }),
} as const satisfies RouteContract;

export const readAllWorkspacesTodayRoute = {
  method: 'GET',
  path: '/api/today/all',
  query: z.object({ tz: timeZoneSchema.optional() }),
  response: allWorkspacesTodayResponseSchema,
} as const satisfies RouteContract;

// Workspace-scoped Day routes.

/** The user's open tickets on one Jira site, and the finished ones of the current sprint, so that a slow or failing one holds up nothing else. */
export const listTicketsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/jira/:jiraConnectionId/tickets',
  slow: true,
  query: z.object({
    /** Asks Jira again how the projects work, instead of using what the hub remembers. */
    workflows: z.enum(['again']).optional(),
  }),
  response: z.object({
    tickets: z.array(listedTicketSchema),
    /** False when there are more than the hub reads. */
    complete: z.boolean(),
    /** False when Jira didn't say which tickets are in a current sprint. */
    sprintsRead: z.boolean(),
    workflows: z.array(projectWorkflowSchema),
    /** True while Jira is still being asked for them, so they can soon be better. */
    workflowsPending: z.boolean(),
  }),
} as const satisfies RouteContract;

export const readTicketRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/jira/:jiraConnectionId/tickets/:ticketKey',
  slow: true,
  response: ticketDetailSchema,
} as const satisfies RouteContract;

/** What the hub itself knows about a ticket. Jira is not asked. */
export const readTicketRecordRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/ticket-record',
  query: z.object({
    ticketKey: ticketKeySchema,
    connectionId: z.string().min(1).optional(),
    tz: timeZoneSchema.optional(),
  }),
  response: ticketRecordSchema,
} as const satisfies RouteContract;

export const transitionTicketRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/jira/:jiraConnectionId/tickets/:ticketKey/transition',
  slow: true,
  body: z.object({
    transitionId: z.string().trim().min(1, 'Choose a status.'),
  }),
  /** The status it has now. */
  response: z.object({ status: z.string(), statusCategory: ticketStatusCategorySchema }),
} as const satisfies RouteContract;

export const listTimeEntriesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/time',
  query: z.object({
    tz: timeZoneSchema.optional(),
    date: isoDateSchema.optional(),
  }),
  response: timeSummarySchema,
} as const satisfies RouteContract;

const recentTicketSchema = z.object({
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  connectionId: z.string().nullable(),
});

export type RecentTicket = z.infer<typeof recentTicketSchema>;

/** Tickets that time was last tracked on, newest first. Jira is not asked. */
export const listRecentTicketsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/recent-tickets',
  response: z.object({ tickets: z.array(recentTicketSchema) }),
} as const satisfies RouteContract;

export const startTimerRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/timer/start',
  body: z.object({
    ticketKey: ticketKeySchema,
    ticketSummary: z.string().trim().max(300).optional(),
    /** The Jira site the ticket is on. */
    connectionId: z.string().min(1).optional(),
  }),
  response: z.object({
    timer: runningTimerSchema,
    stopped: stoppedTimerNoticeSchema.nullable(),
  }),
} as const satisfies RouteContract;

export const addTimeEntryRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/time/entries',
  body: z.object({
    /** Made by the page, so that asking again after a lost answer adds nothing. */
    entryId: z.string().regex(/^[a-z0-9]{12,64}$/),
    ticketKey: ticketKeySchema,
    ticketSummary: z.string().trim().max(300).optional(),
    /** The Jira site the ticket is on. */
    connectionId: z.string().min(1).optional(),
    spent: timeSpentInputSchema,
    comment: timeCommentSchema.optional(),
  }),
  /** An entry that was already there is answered as it is, also when the rest differs from it. */
  response: timeEntrySchema,
} as const satisfies RouteContract;

export const addTimeEntriesBatchRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/time/entries/batch',
  body: z.object({
    entries: z
      .array(
        z.object({
          entryId: z.string().regex(/^[a-z0-9]{12,64}$/),
          ticketKey: ticketKeySchema,
          ticketSummary: z.string().trim().max(300).optional(),
          connectionId: z.string().min(1).optional(),
          spent: timeSpentInputSchema,
          comment: timeCommentSchema.optional(),
        }),
      )
      .min(1)
      .max(100),
  }),
  response: z.object({ entries: z.array(timeEntrySchema) }),
} as const satisfies RouteContract;

const draftTimeRowSchema = z.object({
  day: isoDateSchema,
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  connectionId: z.string().nullable(),
  seconds: z.number().int().min(60).max(86_400),
  comment: z.string(),
  evidence: z.string(),
  estimated: z.boolean(),
  kind: z.enum(['meeting', 'ticket']),
});

export type DraftTimeRow = z.infer<typeof draftTimeRowSchema>;

const draftTimeResponseSchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
  targetSecondsPerDay: z.number().int().positive(),
  rows: z.array(draftTimeRowSchema),
  existingSecondsByDay: z.record(z.string(), z.number().int().nonnegative()),
  notes: z.array(z.string()),
});

export type DraftTimeResponse = z.infer<typeof draftTimeResponseSchema>;

export const draftTimeEntriesRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/time/draft',
  slow: true,
  body: z.object({
    from: isoDateSchema,
    to: isoDateSchema,
    tz: timeZoneSchema.optional(),
    targetHoursPerDay: z.number().min(0.25).max(24).optional(),
    /** Defaults to true (skips Saturday and Sunday). */
    excludeWeekends: z.boolean().optional(),
    /** Specific YYYY-MM-DD dates (days off, holidays) to skip. */
    excludedDays: z.array(isoDateSchema).max(60).optional(),
  }),
  response: draftTimeResponseSchema,
} as const satisfies RouteContract;

export const improveDraftTimeRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/time/draft/improve',
  slow: true,
  body: z.object({
    from: isoDateSchema,
    to: isoDateSchema,
    tz: timeZoneSchema.optional(),
    targetHoursPerDay: z.number().min(0.25).max(24).optional(),
    excludeWeekends: z.boolean().optional(),
    excludedDays: z.array(isoDateSchema).max(60).optional(),
    currentRows: z.array(draftTimeRowSchema).max(200).optional(),
    instruction: z.string().trim().max(2000).optional(),
    tool: agentToolSchema.optional(),
    model: z.string().trim().max(100).optional(),
    effort: z.string().trim().max(30).optional(),
  }),
  response: draftTimeResponseSchema,
} as const satisfies RouteContract;

export const changeTimeEntryRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/time/entries/:entryId',
  body: z
    .object({
      ticketKey: ticketKeySchema,
      ticketSummary: z.string().trim().max(300),
      connectionId: z.string().min(1),
      spent: timeSpentInputSchema,
      comment: timeCommentSchema,
    })
    .partial(),
  response: timeEntrySchema,
} as const satisfies RouteContract;

export const removeTimeEntryRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/time/entries/:entryId',
  response: doneSchema,
} as const satisfies RouteContract;

export const listDayNotesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/notes',
  query: z.object({
    includeResolved: z.enum(['yes']).optional(),
  }),
  response: z.object({ notes: z.array(dayNoteSchema) }),
} as const satisfies RouteContract;

export const addDayNoteRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/notes',
  body: z.object({
    kind: dayNoteKindSchema,
    text: dayNoteTextSchema,
    ticketKey: ticketKeySchema.nullable().optional(),
    person: dayNotePersonSchema.nullable().optional(),
    followUpDate: isoDateSchema.nullable().optional(),
  }),
  response: dayNoteSchema,
} as const satisfies RouteContract;

export const changeDayNoteRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/notes/:noteId',
  body: z
    .object({
      kind: dayNoteKindSchema,
      text: dayNoteTextSchema,
      ticketKey: ticketKeySchema.nullable(),
      person: dayNotePersonSchema.nullable(),
      followUpDate: isoDateSchema.nullable(),
      resolved: z.boolean(),
    })
    .partial(),
  response: dayNoteSchema,
} as const satisfies RouteContract;

export const removeDayNoteRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/notes/:noteId',
  response: doneSchema,
} as const satisfies RouteContract;

/** Asks GitHub, GitLab and the calendars for news. */
export const refreshTodayRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/today/refresh',
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

export const readTodayRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/today',
  query: z.object({ tz: timeZoneSchema.optional() }),
  response: todayResponseSchema,
} as const satisfies RouteContract;
