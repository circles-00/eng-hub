import { agentToolSchema, type FoundTool } from '@eng/contracts';

/** Its sign-in is in the system's keyring, which is good for agents and not for reviews. */
export const isKeyringOnly = ({ canReview, signedIn, problem }: FoundTool) =>
  !canReview && signedIn === true && (problem?.includes('keyring') ?? false);

/** Nobody but the user can sign in, and no agent makes a tool fit for reviews that is not. */
export const canAgentFix = (tool: FoundTool) =>
  tool.path !== null &&
  tool.problem !== null &&
  tool.signedIn !== false &&
  !isKeyringOnly(tool) &&
  agentToolSchema.safeParse(tool.tool).success;
