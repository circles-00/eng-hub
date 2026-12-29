import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

export const calendarProviderSchema = z.enum(['outlook', 'google', 'apple', 'caldav', 'ics']);
export type CalendarProvider = z.infer<typeof calendarProviderSchema>;

export const calendarProviderNames: Readonly<Record<CalendarProvider, string>> = {
  outlook: 'Outlook / Microsoft 365',
  google: 'Google Calendar',
  apple: 'Apple iCloud Calendar',
  caldav: 'iCalendar (.ics) with a password',
  ics: 'iCalendar (.ics feed)',
};

export const calendarRefreshMinutesSchema = z.union([z.literal(15), z.literal(30), z.literal(60)]);
export type CalendarRefreshMinutes = z.infer<typeof calendarRefreshMinutesSchema>;

export const calendarLabelSchema = z
  .string()
  .trim()
  .min(1, 'Give this calendar a name.')
  .max(80, 'Use at most 80 characters.');

export const calendarFeedUrlSchema = z
  .string()
  .trim()
  .min(1, 'Paste the calendar feed address.')
  .max(2_000, 'This address is too long.')
  .refine((url) => /^(https?|webcals?):\/\//i.test(url), 'Use an https:// or webcal:// address.');

export const calendarSyncStateSchema = z.object({
  at: z.iso.datetime(),
  eventCount: z.number().int().nonnegative(),
  problem: z.string().nullable(),
  /** What of the feed was left out, although it synced. */
  notice: z.string().nullable(),
});

export type CalendarSyncState = z.infer<typeof calendarSyncStateSchema>;

export const calendarConnectionSchema = z.object({
  id: z.string(),
  provider: calendarProviderSchema,
  label: z.string(),
  /** Hostname only; the secret token in an ICS URL is stored encrypted in SecretStore. */
  host: z.string(),
  enabled: z.boolean(),
  refreshMinutes: calendarRefreshMinutesSchema,
  lastSync: calendarSyncStateSchema.nullable(),
});

export type CalendarConnection = z.infer<typeof calendarConnectionSchema>;

export const todayCalendarEventSchema = z.object({
  id: z.string(),
  calendarId: z.string(),
  calendarLabel: z.string(),
  provider: calendarProviderSchema,
  title: z.string(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  allDay: z.boolean(),
  location: z.string().nullable(),
  meetingUrl: z.string().nullable(),
  organizer: z.string().nullable(),
  status: z.enum(['confirmed', 'tentative']),
});

export type TodayCalendarEvent = z.infer<typeof todayCalendarEventSchema>;

export const listCalendarsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/calendars',
  response: z.object({ calendars: z.array(calendarConnectionSchema) }),
} as const satisfies RouteContract;

export const addCalendarRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/calendars',
  body: z.object({
    provider: calendarProviderSchema,
    label: calendarLabelSchema,
    url: calendarFeedUrlSchema,
    username: z.string().trim().max(200).optional(),
    password: z.string().max(500).optional(),
    refreshMinutes: calendarRefreshMinutesSchema.optional(),
  }),
  response: calendarConnectionSchema,
  slow: true,
} as const satisfies RouteContract;

export const updateCalendarRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/calendars/:calendarId',
  body: z
    .object({
      label: calendarLabelSchema,
      enabled: z.boolean(),
      refreshMinutes: calendarRefreshMinutesSchema,
      url: calendarFeedUrlSchema,
      username: z.string().trim().max(200),
      password: z.string().max(500),
    })
    .partial(),
  response: calendarConnectionSchema,
  slow: true,
} as const satisfies RouteContract;

export const removeCalendarRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/calendars/:calendarId',
  response: doneSchema,
} as const satisfies RouteContract;

export const syncCalendarsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/calendars/sync',
  body: z.object({ calendarId: z.string().min(1).optional() }),
  response: z.object({ calendars: z.array(calendarConnectionSchema) }),
  slow: true,
} as const satisfies RouteContract;

const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD for a date.');

export const calendarEventsResponseSchema = z.object({
  from: calendarDateSchema,
  to: calendarDateSchema,
  calendars: z.array(calendarConnectionSchema),
  events: z.array(todayCalendarEventSchema),
  syncProblem: z.string().nullable(),
  lastSyncedAt: z.iso.datetime().nullable(),
});

export type CalendarEventsResponse = z.infer<typeof calendarEventsResponseSchema>;

export const listCalendarEventsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/calendars/events',
  query: z.object({
    from: calendarDateSchema.optional(),
    to: calendarDateSchema.optional(),
    tz: z.string().trim().min(1).max(100).optional(),
  }),
  response: calendarEventsResponseSchema,
} as const satisfies RouteContract;
