import {
  addCalendarRoute,
  listCalendarEventsRoute,
  listCalendarsRoute,
  removeCalendarRoute,
  syncCalendarsRoute,
  updateCalendarRoute,
} from '@eng/contracts';
import {
  addCalendar,
  type CalendarServices,
  done,
  listCalendars,
  readCalendarEvents,
  removeCalendar,
  syncCalendars,
  updateCalendar,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function calendarRoutes(services: CalendarServices) {
  return [
    workspaceRoute(listCalendarsRoute, (workspace) =>
      done({ calendars: listCalendars(workspace) }),
    ),
    workspaceRoute(listCalendarEventsRoute, (workspace, { query }) =>
      done(readCalendarEvents(workspace, services.clock, query)),
    ),
    workspaceRoute(addCalendarRoute, (workspace, { body }) =>
      addCalendar(workspace, services, body),
    ),
    workspaceRoute(updateCalendarRoute, (workspace, { params, body }) =>
      updateCalendar(workspace, services, params.calendarId, body),
    ),
    workspaceRoute(removeCalendarRoute, (workspace, { params }) =>
      removeCalendar(workspace, params.calendarId),
    ),
    workspaceRoute(syncCalendarsRoute, (workspace, { body }) =>
      syncCalendars(workspace, services, body.calendarId),
    ),
  ];
}
