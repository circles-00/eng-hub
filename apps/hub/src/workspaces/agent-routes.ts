import {
  answerQuestionRoute,
  attachFileRoute,
  changePermissionsRoute,
  configureAgentRoute,
  continueAgentRoute,
  interruptAgentRoute,
  listAgentsRoute,
  listCommandsRoute,
  proposeAgentRoute,
  readAgentChangesRoute,
  readAgentDefaultsRoute,
  readAgentLinesRoute,
  readAgentLossRoute,
  readAgentPatchesRoute,
  readAgentRoute,
  readAgentSettingsRoute,
  readBranchPlaceRoute,
  readCommentFixRoute,
  readConflictFixRoute,
  readQuestionRoute,
  readShellOutputRoute,
  readSubagentRoute,
  removeAgentRoute,
  removeWaitingRoute,
  saveAgentDefaultsRoute,
  sendCommentsRoute,
  sendPromptRoute,
  sendWaitingRoute,
  startAgentRoute,
  stopAgentRoute,
  stopShellRoute,
} from '@eng/contracts';
import {
  type Agents,
  type AgentWork,
  type BranchFixes,
  done,
  isOnBranch,
  type ProposalServices,
  proposeAgent,
  readAgentDefaults,
  saveAgentDefaults,
} from '@eng/core';
import { pictureRoute } from './picture-route';
import { workspaceRoute } from './workspace-route';

interface Options extends ProposalServices {
  agents: Agents;
  work: AgentWork;
  fixes: BranchFixes;
}

export function agentRoutes({ agents, work, fixes, ...services }: Options) {
  return [
    workspaceRoute(listAgentsRoute, async (workspace) =>
      done({ agents: await agents.listAll(workspace), unsent: agents.unsent(workspace) }),
    ),
    workspaceRoute(readAgentDefaultsRoute, (workspace) => done(readAgentDefaults(workspace))),
    workspaceRoute(saveAgentDefaultsRoute, (workspace, { body }) =>
      saveAgentDefaults(workspace, body),
    ),
    workspaceRoute(proposeAgentRoute, (workspace, { body }) =>
      proposeAgent(workspace, services, body.source),
    ),
    workspaceRoute(startAgentRoute, (workspace, { body }) =>
      isOnBranch(body.source)
        ? fixes.start(workspace, body.source, body)
        : agents.start(workspace, body),
    ),
    workspaceRoute(readBranchPlaceRoute, async (workspace, { params, query }) => {
      const place = await fixes.findPlace(
        workspace,
        { kind: query.for, changeId: params.changeId },
        query.machineId,
      );
      if (!place.ok) return place;
      const { projectId: _, ...found } = place.value;
      return done(found);
    }),
    workspaceRoute(readCommentFixRoute, async (workspace, { params }) => {
      const fix = await fixes.readComments(workspace, params.changeId);
      return fix.ok ? done({ fix: fix.value }) : fix;
    }),
    workspaceRoute(sendCommentsRoute, (workspace, { params: { changeId }, body }) => {
      const { agentId, ...comments } = body;
      return agents.sendComments(workspace, agentId, { ...comments, changeId });
    }),
    workspaceRoute(readConflictFixRoute, async (workspace, { params }) => {
      const fix = await fixes.read(workspace, params.changeId);
      return fix.ok ? done({ fix: fix.value }) : fix;
    }),
    workspaceRoute(readAgentRoute, (workspace, { params }) =>
      agents.read(workspace, params.agentId),
    ),
    workspaceRoute(continueAgentRoute, (workspace, { params }) =>
      agents.continue(workspace, params.agentId),
    ),
    workspaceRoute(stopAgentRoute, (workspace, { params }) =>
      agents.stop(workspace, params.agentId),
    ),
    workspaceRoute(sendPromptRoute, (workspace, { params, body }) =>
      agents.prompt(workspace, params.agentId, body),
    ),
    workspaceRoute(sendWaitingRoute, (workspace, { params, body }) =>
      agents.sendWaiting(workspace, params.agentId, body.promptId),
    ),
    workspaceRoute(removeWaitingRoute, (workspace, { params, body }) =>
      agents.removeWaiting(workspace, params.agentId, body.promptId),
    ),
    workspaceRoute(listCommandsRoute, (workspace, { params }) =>
      agents.commands(workspace, params.agentId),
    ),
    workspaceRoute(readAgentSettingsRoute, (workspace, { params }) =>
      agents.readSettings(workspace, params.agentId),
    ),
    workspaceRoute(changePermissionsRoute, (workspace, { params, body }) =>
      agents.permit(workspace, params.agentId, body.permissions),
    ),
    workspaceRoute(interruptAgentRoute, (workspace, { params }) =>
      agents.interrupt(workspace, params.agentId),
    ),
    workspaceRoute(configureAgentRoute, (workspace, { params, body }) =>
      agents.configure(workspace, params.agentId, body),
    ),
    workspaceRoute(attachFileRoute, (workspace, { params, body: { name, content } }) =>
      agents.attach(workspace, params.agentId, { name, content: Buffer.from(content, 'base64') }),
    ),
    pictureRoute(agents),
    workspaceRoute(readQuestionRoute, async (workspace, { params }) => {
      const question = await agents.question(workspace, params.agentId);
      return question.ok ? done({ question: question.value }) : question;
    }),
    workspaceRoute(answerQuestionRoute, (workspace, { params, body }) =>
      agents.answer(workspace, params.agentId, body),
    ),
    workspaceRoute(readAgentLossRoute, (workspace, { params }) =>
      work.loss(workspace, params.agentId),
    ),
    workspaceRoute(removeAgentRoute, (workspace, { params, body }) =>
      work.remove(workspace, params.agentId, body.lossId),
    ),
    workspaceRoute(readAgentChangesRoute, (workspace, { params }) =>
      work.changes(workspace, params.agentId),
    ),
    workspaceRoute(readAgentPatchesRoute, (workspace, { params, query }) =>
      work.patches(workspace, params.agentId, { version: query.commit, from: query.from ?? 0 }),
    ),
    workspaceRoute(readAgentLinesRoute, (workspace, { params, query: { commit, ...query } }) =>
      work.lines(workspace, params.agentId, { ...query, version: commit }),
    ),
    workspaceRoute(readShellOutputRoute, (workspace, { params }) =>
      agents.readShellOutput(workspace, params.agentId, params.shellId),
    ),
    workspaceRoute(stopShellRoute, (workspace, { params }) =>
      agents.stopShell(workspace, params.agentId, params.shellId),
    ),
    workspaceRoute(readSubagentRoute, (workspace, { params }) =>
      agents.readSubagent(workspace, params.agentId, params.subagentId),
    ),
  ];
}
