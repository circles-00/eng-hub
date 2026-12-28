import {
  addDayNoteRoute,
  addTimeEntryRoute,
  changeDayNoteRoute,
  changeTimeEntryRoute,
  listDayNotesRoute,
  listTicketsRoute,
  listTimeEntriesRoute,
  readAllWorkspacesTodayRoute,
  readRunningTimerRoute,
  readTicketRoute,
  readTodayRoute,
  removeDayNoteRoute,
  removeTimeEntryRoute,
  sendWorklogsRoute,
  startTimerRoute,
  stopRunningTimerRoute,
  transitionTicketRoute,
} from '@eng/contracts';
import {
  addDayNote,
  addTimeEntry,
  changeDayNote,
  changeTimeEntry,
  done,
  listDayNotes,
  listTickets,
  listTimeSummary,
  readAllWorkspacesToday,
  readRunningTimer,
  readTicket,
  readToday,
  removeDayNote,
  removeTimeEntry,
  sendWorklogs,
  startTimer,
  stopRunningTimer,
  type TodayServices,
  transitionTicket,
} from '@eng/core';
import type { Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { workspaceRoute } from './workspace-route';

/** Hub-level Day routes: global single running timer and read-only All Workspaces Today. */
export function addHubDayRoutes(app: Hono<HubEnv>, services: TodayServices): void {
  addRoute(app, readRunningTimerRoute, () => done({ timer: readRunningTimer(services) }));
  addRoute(app, stopRunningTimerRoute, () => done(stopRunningTimer(services)));
  addRoute(app, readAllWorkspacesTodayRoute, async ({ query }) =>
    done(await readAllWorkspacesToday(services, query)),
  );
}

/** Workspace-scoped Day routes: tickets, time entries, worklogs, notes, Today. */
export const dayRoutes = (services: TodayServices) => [
  workspaceRoute(listTicketsRoute, async (workspace) =>
    done(await listTickets(workspace, services.openIssueTracker, services.clock)),
  ),
  workspaceRoute(readTicketRoute, (workspace, { params }) =>
    readTicket(workspace, services.openIssueTracker, services.clock, params.ticketKey),
  ),
  workspaceRoute(transitionTicketRoute, (workspace, { params, body }) =>
    transitionTicket(
      workspace,
      services.openIssueTracker,
      services.clock,
      params.ticketKey,
      body.transitionId,
    ),
  ),
  workspaceRoute(listTimeEntriesRoute, (workspace, { query }) =>
    done(listTimeSummary(services, workspace, query)),
  ),
  workspaceRoute(startTimerRoute, (workspace, { body }) =>
    startTimer(services, workspace.id, body),
  ),
  workspaceRoute(addTimeEntryRoute, (workspace, { body }) => addTimeEntry(workspace, body)),
  workspaceRoute(changeTimeEntryRoute, (workspace, { params, body }) =>
    changeTimeEntry(services.runningTimer, workspace, params.entryId, body),
  ),
  workspaceRoute(removeTimeEntryRoute, (workspace, { params }) =>
    removeTimeEntry(services.runningTimer, workspace, params.entryId),
  ),
  workspaceRoute(sendWorklogsRoute, (workspace, { body }) =>
    sendWorklogs(workspace, services.openIssueTracker, services.clock, body),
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
  workspaceRoute(readTodayRoute, async (workspace, { query }) =>
    done(await readToday(services, workspace, query)),
  ),
];
