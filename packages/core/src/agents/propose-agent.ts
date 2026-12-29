import type { AgentProposal, AgentSource, Place } from '@eng/contracts';
import { isClosed, longestPrompt } from '@eng/contracts';
import { readTicket, readTicketRecord } from '../day/tickets';
import { projectForTicket } from '../day/time-math';
import type { TodayServices } from '../day/today';
import type { OpenForge } from '../ports/forge';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { StoredRemark } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';
import { noSuchProject } from '../reviews/projects';
import { guidelinesFor, longestGuidelines } from './guidelines';
import { proposeConflictFix } from './propose-conflict-fix';
import { oneLine, quoted } from './quote';

export interface ProposalServices extends TodayServices {
  openForge: OpenForge;
  openIssueTracker: OpenIssueTracker;
}

/** What the user could start an agent with for this. */
export async function proposeAgent(
  workspace: WorkspaceContext,
  services: ProposalServices,
  source: AgentSource,
): Promise<Result<AgentProposal>> {
  const guidelines = guidelinesFor(source);
  switch (source.kind) {
    case 'project': {
      const project = workspace.projects.find(source.projectId);
      if (!project) return noSuchProject();
      return done({
        prompt: '',
        guidelines,
        projectId: project.id,
        needsWorktree: false,
        note: null,
      });
    }
    case 'directory':
    case 'fix':
      return done({ prompt: '', guidelines, projectId: null, needsWorktree: false, note: null });
    case 'ticket':
      return proposeForTicket(workspace, services, source);
    case 'findings':
      return proposeFix(workspace, source);
    case 'conflicts':
      return proposeConflictFix(workspace, services, source.changeId);
  }
}

async function proposeForTicket(
  workspace: WorkspaceContext,
  services: ProposalServices,
  { ticketKey, connectionId }: AgentSource & { kind: 'ticket' },
): Promise<Result<AgentProposal>> {
  const projectId = projectForTicket(ticketKey, workspace.projects.list())?.id ?? null;
  const guidelines = guidelinesFor({ kind: 'ticket', ticketKey, connectionId });
  const ticket =
    connectionId === null
      ? undefined
      : await readTicket(workspace, services, connectionId, ticketKey);
  if (!ticket?.ok) {
    if (ticket && ticket.problem.code === 'not_found') return ticket;
    const { summary } = readTicketRecord(services, workspace, { ticketKey });
    const about = summary ? `: ${quoted(summary)}` : '';
    const note = ticket
      ? `Only the key is filled in, because the ticket could not be read. ${ticket.problem.message}`
      : null;
    return done({
      prompt: `${ticketKey}${about}`,
      guidelines,
      projectId,
      needsWorktree: false,
      note,
    });
  }
  const { summary, description, comments } = ticket.value;
  const parts = [
    `${ticketKey}: ${quoted(oneLine(summary))}`,
    description.trim() && `The ticket says:\n\n${quoted(description.trim())}`,
    comments.length > 0 &&
      `Its comments:\n\n${comments.map(({ author, body }) => `${quoted(author)}: ${quoted(body.trim())}`).join('\n\n')}`,
  ];
  const text = parts.filter(Boolean).join('\n\n');
  return done({ ...fitted(text, longestGuidelines), guidelines, projectId, needsWorktree: false });
}

/** One prompt for one or more findings of a change. Dismissed ones are not for fixing. */
function proposeFix(
  workspace: WorkspaceContext,
  source: AgentSource & { kind: 'findings' },
): Result<AgentProposal> {
  const found = findFindings(workspace, source);
  if (!found.ok) return found;
  const { listed, connectionId } = found.value.change;
  const { remarks } = found.value;
  const project = workspace.projects
    .list()
    .find(
      (each) =>
        each.connectionId === connectionId &&
        each.repository.toLowerCase() === listed.repository.toLowerCase(),
    );
  const [first] = remarks;
  const heading =
    remarks.length === 1 && first
      ? `Fix a review finding: ${quoted(oneLine(first.text))}`
      : `Fix ${remarks.length} review findings in ${listed.repository}`;
  const change = `They are about "${quoted(oneLine(listed.title))}" on the branch ${listed.sourceBranch}, which this folder starts from.`;
  const closing =
    'Check each one before you change anything, and say so if it is wrong. Change only what they need, and run the tests for it. Commit when it works, and do not push.';
  const list = remarks.map(
    (remark, index) => `${index + 1}. ${describePlace(remark.place)}\n${describeFinding(remark)}`,
  );
  const { prompt, note } = fitted([heading, change, ...list].join('\n\n'), closing.length);
  return done({
    prompt: `${prompt}\n\n${closing}`,
    note,
    guidelines: null,
    projectId: project?.id ?? null,
    needsWorktree: true,
  });
}

export function findFindings(
  workspace: WorkspaceContext,
  { changeId, remarkIds }: { changeId: string; remarkIds: readonly string[] },
) {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const remarks = workspace.remarks
    .listFor(changeId)
    .filter((remark) => remarkIds.includes(remark.id) && !isClosed(remark));
  if (remarks.length !== new Set(remarkIds).size) {
    return refused('not_found', 'One of these findings is closed or no longer exists.');
  }
  return done({ change: change.value, remarks });
}

function describeFinding({ text, explanation, suggestion }: StoredRemark): string {
  const parts = [
    quoted(text),
    explanation && quoted(explanation),
    suggestion && `Suggested:\n${quoted(suggestion)}`,
  ];
  return parts
    .filter(Boolean)
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `   ${line}` : ''))
    .join('\n');
}

function describePlace(place: Place): string {
  if (place.kind === 'change') return 'The whole change';
  if (place.kind === 'file') return place.path;
  const { path, side, start, end } = place;
  const lines = start === end ? `line ${start}` : `lines ${start} to ${end}`;
  return `${path}, ${lines}${side === 'old' ? ' before the change' : ''}`;
}

/** Leaves room for the rules that come after it, which must never be what is cut. */
function fitted(text: string, rules: number): Pick<AgentProposal, 'prompt' | 'note'> {
  const longest = longestPrompt - rules - 2;
  if (text.length <= longest) return { prompt: text, note: null };
  return {
    prompt: text.slice(0, longest),
    note: 'This is longer than a prompt can be, so its end is missing.',
  };
}
