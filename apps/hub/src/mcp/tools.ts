import {
  addDayNoteRoute,
  changeListSchema,
  libraryKinds,
  startTimerRoute,
  ticketKeySchema,
  timeCommentSchema,
  timeZoneSchema,
} from '@eng/contracts';
import {
  addDayNote,
  addTimeEntry,
  changeDayNote,
  createReviewInbox,
  createWorkflows,
  defaultRules,
  describeItem,
  done,
  findTicket,
  findTickets,
  itemsInUse,
  type Library,
  listDayNotes,
  listTimeSummary,
  localDateString,
  newId,
  type OpenForge,
  type Result,
  readFindings,
  readRunningTimer,
  readStandup,
  readTicketRecord,
  refused,
  startTimer,
  stopRunningTimer,
  type TicketServices,
  type TodayServices,
  type WorkspaceContext,
} from '@eng/core';
import { z } from 'zod';
import { defineTool, type Tool } from './tool';

export type ToolServices = TodayServices &
  TicketServices & {
    openForge: OpenForge;
    shared: Library;
  };

const timeZone = timeZoneSchema
  .default(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  .describe("An IANA name such as Europe/Paris. Left out, it is the hub computer's.");
const connectionId = z
  .string()
  .min(1)
  .optional()
  .describe('The Jira site, from find_tickets. Only needed when two sites have the same key.');
const ticketSummary = z
  .string()
  .trim()
  .max(300)
  .optional()
  .describe("The ticket's title, to show with the time.");
const repository = z
  .string()
  .trim()
  .optional()
  .describe('A project of this workspace, such as acme/web. Left out, it is the workspace.');

/** What agents and the user's own terminals can do. Everything that writes stays in the hub. */
export function createTools(services: ToolServices): Tool[] {
  const withWorkflows = { ...services, workflows: createWorkflows(services.clock) };
  const inbox = createReviewInbox(services);

  /** Another workspace's timer is none of this one's business, so it doesn't show. */
  function timerOf({ id }: WorkspaceContext) {
    const timer = readRunningTimer(services);
    return timer?.workspaceId === id ? timer : null;
  }

  return [
    defineTool({
      name: 'find_tickets',
      title: 'Find tickets',
      description:
        "Lists the user's open Jira tickets, and the finished ones of the current sprint, last changed first.",
      input: z.object({
        search: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe('Words that must all be in the key, title or status.'),
      }),
      run: async (workspace, { search }) =>
        done(await findTickets(workspace, withWorkflows, search)),
    }),
    defineTool({
      name: 'read_ticket',
      title: 'Read a ticket',
      description:
        'Reads one Jira ticket with its description and comments, and what the hub has on it: time, notes, pull requests and agents.',
      input: z.object({ ticketKey: ticketKeySchema, connectionId, timeZone }),
      async run(workspace, { ticketKey, connectionId, timeZone: tz }) {
        const found = await findTicket(workspace, services, { ticketKey, connectionId });
        const inHub = readTicketRecord(services, workspace, {
          ticketKey,
          tz,
          connectionId: found.ok ? found.value.connectionId : connectionId,
        });
        if (found.ok) {
          const { description, comments, transitions: _, ...ticket } = found.value;
          // Last, and newest first, because a long answer is cut at its end.
          return done({ ...ticket, inHub, description, comments: comments.toReversed() });
        }
        const { timeEntries, notes, linkedChanges, linkedAgents } = inHub;
        const isKnown = [timeEntries, notes, linkedChanges, linkedAgents].some(
          (list) => list.length > 0,
        );
        return isKnown ? done({ problem: found.problem.message, inHub }) : found;
      },
    }),
    defineTool({
      name: 'read_timer',
      title: 'Read the running timer',
      description: 'Says which ticket the timer runs on in this workspace. Null when none does.',
      input: z.object({}),
      run: (workspace) => done({ timer: timerOf(workspace) }),
    }),
    defineTool({
      name: 'list_time',
      title: 'List time entries',
      description: 'Lists the time tracked on a day and in its week, with totals.',
      input: z.object({
        date: z.iso.date().optional().describe('Left out, it is today.'),
        timeZone,
      }),
      run: (workspace, { date, timeZone: tz }) =>
        done({
          ...listTimeSummary(services, workspace, { date, tz }),
          running: timerOf(workspace),
        }),
    }),
    defineTool({
      name: 'list_notes',
      title: 'List blockers and what is waited on',
      description: 'Lists open blockers, risks, and what the user waits for from someone.',
      input: z.object({
        includeResolved: z.boolean().default(false),
      }),
      run: (workspace, options) => done({ notes: listDayNotes(workspace, options) }),
    }),
    defineTool({
      name: 'list_changes',
      title: 'List pull requests',
      description:
        "Lists pull and merge requests: those that wait for the user's review, the user's own, or all open ones of the workspace's projects.",
      input: z.object({ list: changeListSchema.default('to_review') }),
      async run(workspace, { list }) {
        const { groups, sources } = await inbox.read(workspace, { list, isUrgent: false });
        return done({ changes: groups.flatMap(({ changes }) => changes), sources });
      },
    }),
    defineTool({
      name: 'read_findings',
      title: 'Read the findings of a review',
      description:
        "Reads what the AI review and the user found in a pull request, with the user's decision on each finding. Nothing here can be changed or posted.",
      input: z.object({ changeId: z.string().describe('The id from list_changes.') }),
      run(workspace, { changeId }) {
        const read = readFindings(workspace, changeId);
        if (!read.ok) return read;
        const { change, aiReview, findings } = read.value;
        return done({
          change,
          aiReview: aiReview && {
            ...{ state: aiReview.state, problem: aiReview.problem, commit: aiReview.commit },
            ...{ verdict: aiReview.verdict, summary: aiReview.summary },
            ticketCoverage: aiReview.ticketCoverage,
          },
          findings,
        });
      },
    }),
    defineTool({
      name: 'read_standup',
      title: 'Read the standup summary',
      description:
        'Says what was done on the last day at work, what is next and what is in the way, for a daily standup.',
      input: z.object({ timeZone }),
      run: async (workspace, { timeZone: tz }) =>
        done(await readStandup(withWorkflows, workspace, { tz })),
    }),
    defineTool({
      name: 'list_rules_and_skills',
      title: 'List rules and skills',
      description:
        "Lists the user's rules, skills and agent profiles for a project. Read and follow the rules before you work in that project, and a skill when it fits the task.",
      input: z.object({ repository }),
      isInstructions: true,
      run(workspace, input) {
        const found = libraryOf(services, workspace, input.repository);
        if (!found.ok) return found;
        const { items, defaults } = found.value;
        return done({
          items: [
            ...items.map(describeItem).map(({ kind, name, description }) => ({
              ...{ kind, name, description },
            })),
            ...defaults.map(({ name, text }) => ({
              ...{ kind: 'rule', name, description: text.split('\n')[0] },
            })),
          ],
        });
      },
    }),
    defineTool({
      name: 'read_rule_or_skill',
      title: 'Read a rule or skill',
      description: "Reads the full text of one of the user's rules, skills or agent profiles.",
      input: z.object({ kind: z.enum(libraryKinds), name: z.string().trim(), repository }),
      isInstructions: true,
      run(workspace, { kind, name, ...input }) {
        const found = libraryOf(services, workspace, input.repository);
        if (!found.ok) return found;
        const { items, defaults } = found.value;
        const item = items.find((each) => each.kind === kind && each.name === name);
        if (item) {
          return done({
            files: item.files.map(({ path, encoding, content }) => ({
              path,
              text: encoding === 'utf8' ? content : null,
            })),
          });
        }
        const rule = kind === 'rule' && defaults.find((each) => each.name === name);
        if (rule) return done({ files: [{ path: `${name}.md`, text: rule.text }] });
        return refused('not_found', `There is no ${kind} called ${name} here.`);
      },
    }),
    defineTool({
      name: 'log_time',
      title: 'Log time',
      description: 'Adds time spent on a ticket to the hub. It never goes to Jira.',
      writes: true,
      input: z.object({
        ticketKey: ticketKeySchema,
        minutes: z.number().int().min(1).max(1_440),
        day: z.iso.date().optional().describe('Left out, it is today.'),
        comment: timeCommentSchema.optional().describe('What was done, in one line.'),
        ...{ ticketSummary, connectionId, timeZone },
      }),
      run: (workspace, { minutes, day, timeZone: tz, ...input }) =>
        addTimeEntry(workspace, {
          ...input,
          entryId: newId(),
          spent: {
            kind: 'day',
            day: day ?? localDateString(services.clock.now(), tz),
            seconds: minutes * 60,
          },
        }),
    }),
    defineTool({
      name: 'start_timer',
      title: 'Start the timer',
      description:
        "Starts the user's timer on a ticket. Only one runs at a time, so any other one stops, also outside of this workspace. The answer says so, and the user should hear it.",
      writes: true,
      input: startTimerRoute.body.extend({ ticketSummary, connectionId }),
      run(workspace, input) {
        const started = startTimer(services, workspace.id, input);
        if (!started.ok) return started;
        const { timer, stopped } = started.value;
        const isElsewhere = stopped && stopped.workspaceId !== workspace.id;
        return done({
          timer,
          stopped: isElsewhere
            ? 'A timer outside of this workspace was running. It stopped.'
            : stopped,
        });
      },
    }),
    defineTool({
      name: 'stop_timer',
      title: 'Stop the timer',
      description: "Stops the user's timer when it runs on a ticket of this workspace.",
      writes: true,
      input: z.object({}),
      run: (workspace) => done(timerOf(workspace) ? stopRunningTimer(services) : { stopped: null }),
    }),
    defineTool({
      name: 'add_note',
      title: 'Add a blocker or something waited on',
      description: 'Adds a blocker, a risk, or something the user waits for, to the hub.',
      writes: true,
      input: addDayNoteRoute.body,
      run: (workspace, input) => addDayNote(workspace, services.clock, input),
    }),
    defineTool({
      name: 'resolve_note',
      title: 'Resolve a blocker or something waited on',
      description: 'Marks a blocker, a risk, or something waited on as resolved.',
      writes: true,
      input: z.object({ noteId: z.string().describe('The id from list_notes.') }),
      run: (workspace, { noteId }) =>
        changeDayNote(workspace, services.clock, noteId, { resolved: true }),
    }),
  ];
}

function libraryOf(
  { shared }: ToolServices,
  workspace: WorkspaceContext,
  repository: string | undefined,
): Result<{
  items: ReturnType<typeof itemsInUse>;
  defaults: ReturnType<typeof defaultRules>;
}> {
  const projects = workspace.projects.list();
  const project = projects.find(
    (each) => each.repository.toLowerCase() === repository?.toLowerCase(),
  );
  if (repository && !project) {
    const known = projects.map((each) => each.repository).join(', ') || 'none';
    return refused(
      'not_found',
      `This workspace has no project ${repository}. Its projects: ${known}.`,
    );
  }
  const projectId = project?.id ?? null;
  return done({
    items: itemsInUse(workspace, shared, projectId),
    defaults: defaultRules(workspace, shared, projectId),
  });
}
