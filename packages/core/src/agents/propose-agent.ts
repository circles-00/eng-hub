import type {
  AgentProposal,
  AgentPrPolicy,
  AgentSource,
  AgentWorkMode,
  Place,
} from '@eng/contracts';
import { longestPrompt } from '@eng/contracts';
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
import { readAgentDefaults } from './agent-settings';
import { proposeConflictFix } from './propose-conflict-fix';
import { oneLine, quoted } from './quote';

export interface ProposalServices extends TodayServices {
  openForge: OpenForge;
  openIssueTracker: OpenIssueTracker;
}

export interface ProposalOptions {
  workMode?: AgentWorkMode | undefined;
  prPolicy?: AgentPrPolicy | undefined;
}

const prInstructions: Readonly<Record<AgentPrPolicy, string>> = {
  commit_only:
    'Commit your changes locally with a clear commit message once checks pass. Do not push and do not open a pull or merge request.',
  pr_on_approve:
    'Commit your changes locally once checks pass. Ask for my approval before pushing or opening a pull or merge request.',
  auto_pr:
    'Commit your changes once checks pass, push the branch, and open a pull or merge request linking the ticket.',
};

export function ticketPromptGuidelines(workMode: AgentWorkMode, prPolicy: AgentPrPolicy): string {
  if (workMode === 'plan') {
    return [
      'Guidelines (Analyse & Plan mode):',
      '- Read `AGENTS.md` (and `CLAUDE.md` if present) and inspect the relevant files to understand the ticket and codebase.',
      '- Do not edit files or commit anything yet.',
      '- Help me understand this ticket clearly: state the core goal, the exact files/flows involved, non-obvious edge cases or risks, and a short step-by-step plan.',
      '- Keep your answer concise and high-signal: no filler, no overly detailed walls of text, only what is genuinely important.',
    ].join('\n');
  }
  return [
    'Guidelines (Work mode):',
    '- Read and strictly follow `AGENTS.md` (and `CLAUDE.md` if present) in this folder before changing code.',
    '- Implement the solution cleanly and run the relevant checks and tests to verify it.',
    '- Before finishing, review your diff and remove unnecessary or redundant code comments (keep only non-obvious "why" explanations if truly needed).',
    `- ${prInstructions[prPolicy]}`,
  ].join('\n');
}

/** What the user could start an agent with for this. */
export async function proposeAgent(
  workspace: WorkspaceContext,
  services: ProposalServices,
  source: AgentSource,
  options: ProposalOptions = {},
): Promise<Result<AgentProposal>> {
  const defaults = readAgentDefaults(workspace);
  const workMode = options.workMode ?? defaults.workMode;
  const prPolicy = options.prPolicy ?? defaults.prPolicy;

  switch (source.kind) {
    case 'project': {
      const project = workspace.projects.find(source.projectId);
      if (!project) return noSuchProject();
      return done({ prompt: '', projectId: project.id, needsWorktree: false, note: null });
    }
    case 'directory':
    case 'fix':
      return done({ prompt: '', projectId: null, needsWorktree: false, note: null });
    case 'ticket':
      return proposeForTicket(workspace, services, source, workMode, prPolicy);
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
  workMode: AgentWorkMode,
  prPolicy: AgentPrPolicy,
): Promise<Result<AgentProposal>> {
  const projectId = projectForTicket(ticketKey, workspace.projects.list())?.id ?? null;
  const verb = workMode === 'plan' ? 'Analyse and plan' : 'Work on';
  const guidelines = ticketPromptGuidelines(workMode, prPolicy);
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
      ...fitted(`${verb} ${ticketKey}${about}\n\n${guidelines}`),
      projectId,
      needsWorktree: false,
      note,
    });
  }
  const { summary, description, comments } = ticket.value;
  const parts = [
    `${verb} ${ticketKey}: ${quoted(summary)}`,
    description.trim() && `The ticket says:\n\n${quoted(description.trim())}`,
    comments.length > 0 &&
      `Its comments:\n\n${comments.map(({ author, body }) => `${quoted(author)}: ${quoted(body.trim())}`).join('\n\n')}`,
    guidelines,
  ];
  return done({ ...fitted(parts.filter(Boolean).join('\n\n')), projectId, needsWorktree: false });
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
  return done({
    ...fitted([heading, change, ...list, closing].join('\n\n')),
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
    .filter(({ id, decision }) => remarkIds.includes(id) && decision !== 'dismissed');
  if (remarks.length !== new Set(remarkIds).size) {
    return refused('not_found', 'One of these findings was dismissed or no longer exists.');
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

function fitted(prompt: string): Pick<AgentProposal, 'prompt' | 'note'> {
  if (prompt.length <= longestPrompt) return { prompt, note: null };
  return {
    prompt: prompt.slice(0, longestPrompt),
    note: 'This is longer than a prompt can be, so its end is missing.',
  };
}
