import { z } from 'zod';
import { doneSchema } from './done';
import { forgeNameSchema } from './forges';
import type { RouteContract } from './route';
import { workspaceColours } from './workspaces';

export const ticketKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,49}-\d{1,10}$/, 'A ticket key looks like WEB-123.');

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

export const timeEntrySyncStatusSchema = z.enum([
  'unsent',
  /** It was sent, but Jira never confirmed that it saved it. */
  'unconfirmed',
  'synced',
  'modified',
]);

export type TimeEntrySyncStatus = z.infer<typeof timeEntrySyncStatusSchema>;

const timeEntrySchema = z.object({
  id: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  comment: z.string(),
  worklogId: z.string().nullable(),
  /** The Jira site its ticket is on, once that is known. No connection when it was removed. */
  site: z.object({ connectionId: z.string().nullable(), host: z.string() }).nullable(),
  syncStatus: timeEntrySyncStatusSchema,
  lastSyncedAt: z.iso.datetime().nullable(),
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
  state: z.string(),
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
  timeZone: z.string(),
  /** Those with time in the day or week, newest first. */
  dayEntries: z.array(timeEntrySchema),
  weekEntries: z.array(timeEntrySchema),
  running: runningTimerSchema.nullable(),
  dayTotals: timeTotalsBucketSchema,
  weekTotals: timeTotalsBucketSchema,
  jiraConnections: z.array(z.object({ id: z.string(), label: z.string(), site: z.string() })),
});

export type TimeSummary = z.infer<typeof timeSummarySchema>;

const worklogSendOutcomeSchema = z.object({
  entryId: z.string(),
  ticketKey: z.string(),
  outcome: z.enum(['created', 'updated', 'skipped', 'failed', 'unconfirmed']),
  worklogId: z.string().nullable(),
  problem: z.string().nullable(),
});

export type WorklogSendOutcome = z.infer<typeof worklogSendOutcomeSchema>;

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
  why: z.string(),
});

const todayResponseSchema = z.object({
  date: isoDateSchema,
  needsYou: z.object({
    agents: z.array(todayAgentItemSchema),
    followUpsDue: z.array(dayNoteSchema),
    blockers: z.array(dayNoteSchema),
  }),
  runningTimer: runningTimerSchema.nullable(),
  reviewsAwaiting: z.array(todayReviewItemSchema),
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

/** The user's open tickets on one Jira site, so that a slow or failing one holds up nothing else. */
export const listTicketsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/jira/:jiraConnectionId/tickets',
  slow: true,
  response: z.object({
    tickets: z.array(ticketSummarySchema),
    /** False when there are more than the hub reads. */
    complete: z.boolean(),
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
  query: z.object({ ticketKey: ticketKeySchema, connectionId: z.string().min(1).optional() }),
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
    ticketKey: ticketKeySchema,
    ticketSummary: z.string().trim().max(300).optional(),
    startedAt: z.iso.datetime({ offset: true }),
    endedAt: z.iso.datetime({ offset: true }),
    comment: timeCommentSchema.optional(),
  }),
  response: timeEntrySchema,
} as const satisfies RouteContract;

export const changeTimeEntryRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/time/entries/:entryId',
  body: z
    .object({
      ticketKey: ticketKeySchema,
      ticketSummary: z.string().trim().max(300).nullable(),
      startedAt: z.iso.datetime({ offset: true }),
      endedAt: z.iso.datetime({ offset: true }),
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

const worklogToSendSchema = z.object({
  entryId: z.string().min(1),
  ticketKey: ticketKeySchema,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  comment: timeCommentSchema,
  /** The worklog it updates, or null when it adds one. */
  worklogId: z.string().nullable(),
  connectionId: z.string().min(1),
  /** The user wants it sent even though an earlier try may have been saved. */
  sendAgain: z.boolean().optional(),
});

/** One time entry exactly as the user saw it when they confirmed. */
export type WorklogToSend = z.infer<typeof worklogToSendSchema>;

export const sendWorklogsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/time/worklogs',
  slow: true,
  body: z.object({
    entries: z.array(worklogToSendSchema).min(1, 'Choose at least one time entry.').max(100),
  }),
  response: z.object({ results: z.array(worklogSendOutcomeSchema) }),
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

export const readTodayRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/today',
  query: z.object({ tz: timeZoneSchema.optional() }),
  response: todayResponseSchema,
} as const satisfies RouteContract;
