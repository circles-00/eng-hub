import { z } from 'zod';
import { isoDateSchema, timeCommentSchema, timeZoneSchema } from './day';
import type { RouteContract } from './route';
import { ticketKeySchema } from './tickets';

export const redmineProjectSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  identifier: z.string(),
});

export type RedmineProject = z.infer<typeof redmineProjectSchema>;

export const redmineTrackerSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
});

export type RedmineTracker = z.infer<typeof redmineTrackerSchema>;

export const redmineActivitySchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  isDefault: z.boolean(),
});

export type RedmineActivity = z.infer<typeof redmineActivitySchema>;

export const redmineSettingsSchema = z.object({
  connectionId: z.string(),
  defaultProjectId: z.number().int().positive().nullable(),
  defaultTrackerId: z.number().int().positive().nullable(),
  defaultActivityId: z.number().int().positive().nullable(),
  meetingsIssueId: z.number().int().positive().nullable(),
  meetingsActivityId: z.number().int().positive().nullable(),
  dailyTargetHours: z.number().min(0.25).max(24).nullable(),
});

export type RedmineSettings = z.infer<typeof redmineSettingsSchema>;

export const redmineMetaSchema = z.object({
  projects: z.array(redmineProjectSchema),
  trackers: z.array(redmineTrackerSchema),
  activities: z.array(redmineActivitySchema),
  settings: redmineSettingsSchema,
});

export type RedmineMeta = z.infer<typeof redmineMetaSchema>;

export const redmineIssueRefSchema = z.object({
  id: z.number().int().positive(),
  subject: z.string(),
  url: z.string(),
  projectId: z.number().int().positive(),
  projectName: z.string(),
  status: z.string(),
  isClosed: z.boolean(),
});

export type RedmineIssueRef = z.infer<typeof redmineIssueRefSchema>;

export const redmineTicketLinkSchema = z.object({
  ticketKey: z.string(),
  connectionId: z.string(),
  issue: redmineIssueRefSchema,
});

export type RedmineTicketLink = z.infer<typeof redmineTicketLinkSchema>;

export const redminePlannedIssueSchema = z.object({
  ticketKey: z.string(),
  subject: z.string(),
  projectId: z.number().int().positive().nullable(),
  trackerId: z.number().int().positive().nullable(),
  issueType: z.string().nullable(),
});

export type RedminePlannedIssue = z.infer<typeof redminePlannedIssueSchema>;

export const redminePlannedPushEntrySchema = z.object({
  entryId: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  spentOn: isoDateSchema,
  seconds: z.number().int().positive(),
  hours: z.number().positive(),
  comment: z.string(),
  redmineIssueId: z.number().int().positive().nullable(),
  redmineIssueUrl: z.string().nullable(),
  redmineIssueSubject: z.string().nullable(),
  activityId: z.number().int().positive().nullable(),
  /** Hours already logged by the user on this Redmine issue on this day, to warn against duplicates. */
  existingRedmineHoursOnDay: z.number().nonnegative(),
});

export type RedminePlannedPushEntry = z.infer<typeof redminePlannedPushEntrySchema>;

export const redminePushPlanSchema = z.object({
  connectionId: z.string(),
  connectionLabel: z.string(),
  issuesToCreate: z.array(redminePlannedIssueSchema),
  entriesToPush: z.array(redminePlannedPushEntrySchema),
  /** Remote Redmine entries in this date range that are not yet in the hub. Must pull first when > 0. */
  unpulledRemoteCount: z.number().int().nonnegative(),
  unpulledRemoteDates: z.array(isoDateSchema),
  meta: redmineMetaSchema,
});

export type RedminePushPlan = z.infer<typeof redminePushPlanSchema>;

export const redminePushResultSchema = z.object({
  createdIssues: z.array(redmineTicketLinkSchema),
  pushedEntryIds: z.array(z.string()),
  skippedEntryIds: z.array(z.string()),
  failed: z.array(
    z.object({
      kind: z.enum(['issue', 'entry']),
      id: z.string(),
      message: z.string(),
    }),
  ),
});

export type RedminePushResult = z.infer<typeof redminePushResultSchema>;

export const redminePullCandidateSchema = z.object({
  redmineTimeEntryId: z.number().int().positive(),
  issueId: z.number().int().positive().nullable(),
  issueSubject: z.string().nullable(),
  issueUrl: z.string().nullable(),
  projectName: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  spentOn: isoDateSchema,
  hours: z.number().positive(),
  seconds: z.number().int().positive(),
  activityName: z.string(),
  comments: z.string(),
  /** Local unsynced entry that matches this remote entry and will be overridden/locked in place. */
  matchedLocalEntryId: z.string().nullable(),
});

export type RedminePullCandidate = z.infer<typeof redminePullCandidateSchema>;

export const redminePullPlanSchema = z.object({
  connectionId: z.string(),
  connectionLabel: z.string(),
  entriesToImport: z.array(redminePullCandidateSchema),
  alreadySyncedCount: z.number().int().nonnegative(),
  /** Local unsynced entries in this scope that have no matching remote entry and will stay untouched. */
  untouchedLocalCount: z.number().int().nonnegative(),
  untouchedLocalSeconds: z.number().int().nonnegative(),
});

export type RedminePullPlan = z.infer<typeof redminePullPlanSchema>;

export const redminePullResultSchema = z.object({
  importedCount: z.number().int().nonnegative(),
  linkedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
});

export type RedminePullResult = z.infer<typeof redminePullResultSchema>;

// Routes

export const readRedmineMetaRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/redmine/:connectionId/meta',
  slow: true,
  response: redmineMetaSchema,
} as const satisfies RouteContract;

export const saveRedmineSettingsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/redmine/:connectionId/settings',
  body: z.object({
    defaultProjectId: z.number().int().positive().nullable().optional(),
    defaultTrackerId: z.number().int().positive().nullable().optional(),
    defaultActivityId: z.number().int().positive().nullable().optional(),
    meetingsIssueId: z.number().int().positive().nullable().optional(),
    meetingsActivityId: z.number().int().positive().nullable().optional(),
    dailyTargetHours: z.number().min(0.25).max(24).nullable().optional(),
  }),
  response: redmineSettingsSchema,
} as const satisfies RouteContract;

export const listRedmineLinksRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/redmine/links',
  response: z.object({ links: z.array(redmineTicketLinkSchema) }),
} as const satisfies RouteContract;

export const resolveRedmineLinksRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/resolve',
  slow: true,
  body: z.object({
    ticketKeys: z.array(ticketKeySchema).min(1).max(100),
    refresh: z.boolean().optional(),
  }),
  response: z.object({
    links: z.array(redmineTicketLinkSchema),
    unmatched: z.array(z.string()),
  }),
} as const satisfies RouteContract;

export const createRedmineIssueRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/issues',
  slow: true,
  body: z.object({
    ticketKey: ticketKeySchema,
    subject: z.string().trim().min(1, 'Enter a subject.').max(255),
    projectId: z.number().int().positive(),
    trackerId: z.number().int().positive().optional(),
    description: z.string().max(10_000).optional(),
    assignToMe: z.boolean().optional(),
  }),
  response: redmineTicketLinkSchema,
} as const satisfies RouteContract;

export const planRedminePushRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/push/plan',
  slow: true,
  body: z.discriminatedUnion('scope', [
    z.object({
      scope: z.literal('day'),
      date: isoDateSchema,
      tz: timeZoneSchema.optional(),
    }),
    z.object({
      scope: z.literal('all'),
      tz: timeZoneSchema.optional(),
    }),
  ]),
  response: redminePushPlanSchema,
} as const satisfies RouteContract;

export const executeRedminePushRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/push/execute',
  slow: true,
  body: z.object({
    issuesToCreate: z
      .array(
        z.object({
          ticketKey: ticketKeySchema,
          subject: z.string().trim().min(1).max(255),
          projectId: z.number().int().positive(),
          trackerId: z.number().int().positive().optional(),
          assignToMe: z.boolean().optional(),
        }),
      )
      .max(100),
    entriesToPush: z
      .array(
        z.object({
          entryId: z.string().min(1),
          spentOn: isoDateSchema,
          hours: z.number().positive().max(24),
          activityId: z.number().int().positive(),
          comment: timeCommentSchema.optional(),
        }),
      )
      .max(200),
  }),
  response: redminePushResultSchema,
} as const satisfies RouteContract;

export const planRedminePullRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/pull/plan',
  slow: true,
  body: z.discriminatedUnion('scope', [
    z.object({
      scope: z.literal('day'),
      date: isoDateSchema,
      tz: timeZoneSchema.optional(),
    }),
    z.object({
      scope: z.literal('all'),
      from: isoDateSchema.optional(),
      to: isoDateSchema.optional(),
      tz: timeZoneSchema.optional(),
    }),
  ]),
  response: redminePullPlanSchema,
} as const satisfies RouteContract;

export const executeRedminePullRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/redmine/:connectionId/pull/execute',
  slow: true,
  body: z.object({
    entries: z
      .array(
        z.object({
          redmineTimeEntryId: z.number().int().positive(),
          issueId: z.number().int().positive(),
          issueUrl: z.string(),
          ticketKey: ticketKeySchema,
          ticketSummary: z.string().trim().max(300).nullable().optional(),
          spentOn: isoDateSchema,
          seconds: z.number().int().min(60).max(86_400),
          comments: timeCommentSchema.optional(),
          matchedLocalEntryId: z.string().nullable().optional(),
        }),
      )
      .min(1)
      .max(200),
  }),
  response: redminePullResultSchema,
} as const satisfies RouteContract;
