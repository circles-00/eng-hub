import {
  addDayNoteRoute,
  addTimeEntriesBatchRoute,
  addTimeEntryRoute,
  changeDayNoteRoute,
  changeTimeEntryRoute,
  draftTimeEntriesRoute,
  improveDraftTimeRoute,
  listDayNotesRoute,
  listRecentTicketsRoute,
  listTicketsRoute,
  listTimeEntriesRoute,
  readAllWorkspacesTodayRoute,
  readRunningTimerRoute,
  readTicketRecordRoute,
  readTicketRoute,
  readTodayRoute,
  refreshTodayRoute,
  removeDayNoteRoute,
  removeTimeEntryRoute,
  startTimerRoute,
  stopRunningTimerRoute,
  transitionTicketRoute,
} from '@eng/contracts';
import {
  addDayNote,
  addTimeEntries,
  addTimeEntry,
  type CalendarServices,
  changeDayNote,
  changeTimeEntry,
  createWorkflows,
  done,
  draftTimeEntries,
  improveDraftTimeWithAi,
  listDayNotes,
  listRecentTickets,
  listTickets,
  listTimeSummary,
  type Machines,
  type ReviewInbox,
  readAllWorkspacesToday,
  readRunningTimer,
  readTicket,
  readTicketRecord,
  readToday,
  refreshToday,
  removeDayNote,
  removeTimeEntry,
  startTimer,
  stopRunningTimer,
  type TicketServices,
  type TodayServices,
  transitionTicket,
} from '@eng/core';
import type { Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { workspaceRoute } from './workspace-route';

type DayServices = TodayServices &
  TicketServices &
  CalendarServices & { inbox: ReviewInbox; machines?: Machines | undefined };

/** Hub-level Day routes: global single running timer and read-only All Workspaces Today. */
export function addHubDayRoutes(app: Hono<HubEnv>, services: TodayServices): void {
  addRoute(app, readRunningTimerRoute, () => done({ timer: readRunningTimer(services) }));
  addRoute(app, stopRunningTimerRoute, () => done(stopRunningTimer(services)));
  addRoute(app, readAllWorkspacesTodayRoute, ({ query }) =>
    done(readAllWorkspacesToday(services, query)),
  );
}

/** Workspace-scoped Day routes: tickets, time entries, notes, Today. */
export function dayRoutes(services: DayServices) {
  const ticketServices = { ...services, workflows: createWorkflows(services.clock) };
  return [
    workspaceRoute(listTicketsRoute, (workspace, { params, query }) =>
      listTickets(workspace, ticketServices, params.jiraConnectionId, query.workflows === 'again'),
    ),
    workspaceRoute(readTicketRoute, (workspace, { params }) =>
      readTicket(workspace, services, params.jiraConnectionId, params.ticketKey),
    ),
    workspaceRoute(readTicketRecordRoute, (workspace, { query }) =>
      done(readTicketRecord(services, workspace, query)),
    ),
    workspaceRoute(transitionTicketRoute, (workspace, { params, body }) =>
      transitionTicket(
        workspace,
        services,
        params.jiraConnectionId,
        params.ticketKey,
        body.transitionId,
      ),
    ),
    workspaceRoute(listTimeEntriesRoute, (workspace, { query }) =>
      done(listTimeSummary(services, workspace, query)),
    ),
    workspaceRoute(listRecentTicketsRoute, (workspace) =>
      done({ tickets: listRecentTickets(workspace) }),
    ),
    workspaceRoute(startTimerRoute, (workspace, { body }) =>
      startTimer(services, workspace.id, body),
    ),
    workspaceRoute(addTimeEntryRoute, (workspace, { body }) => addTimeEntry(workspace, body)),
    workspaceRoute(addTimeEntriesBatchRoute, (workspace, { body }) => {
      const saved = addTimeEntries(workspace, body.entries);
      return saved.ok ? done({ entries: saved.value }) : saved;
    }),
    workspaceRoute(draftTimeEntriesRoute, (workspace, { body }) =>
      draftTimeEntries(workspace, services, body),
    ),
    workspaceRoute(improveDraftTimeRoute, (workspace, { body }, signal) =>
      improveDraftTimeWithAi(workspace, services, body, signal),
    ),
    workspaceRoute(changeTimeEntryRoute, (workspace, { params, body }) =>
      changeTimeEntry(services.runningTimer, workspace, params.entryId, body),
    ),
    workspaceRoute(removeTimeEntryRoute, (workspace, { params }) =>
      removeTimeEntry(services.runningTimer, workspace, params.entryId),
    ),
    workspaceRoute(listDayNotesRoute, (workspace, { query }) =>
      done({
        notes: listDayNotes(workspace, { includeResolved: query.includeResolved === 'yes' }),
      }),
    ),
    workspaceRoute(addDayNoteRoute, (workspace, { body }) =>
      addDayNote(workspace, services.clock, body),
    ),
    workspaceRoute(changeDayNoteRoute, (workspace, { params, body }) =>
      changeDayNote(workspace, services.clock, params.noteId, body),
    ),
    workspaceRoute(removeDayNoteRoute, (workspace, { params }) =>
      removeDayNote(workspace, params.noteId),
    ),
    workspaceRoute(readTodayRoute, (workspace, { query }) =>
      done(readToday(services, workspace, query)),
    ),
    workspaceRoute(refreshTodayRoute, async (workspace) => {
      await refreshToday(workspace, services, services.inbox);
      return done({ done: true });
    }),
  ];
}
