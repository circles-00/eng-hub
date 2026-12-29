import { reviewToolNames } from '@eng/contracts';
import type { ReviewEngineProblem } from '@eng/core';
import { boxExits } from './box';
import type { Tool } from './tool';

const programNotFound = 127;

/** What went wrong, from the tool's own words, and what the user can do about it. */
export function explainFailure(
  tool: Tool,
  device: string,
  exitCode: number,
  said: string,
): ReviewEngineProblem {
  const text = said.trim();
  if (exitCode === boxExits.noConversation || tool.failures.noSession.test(text)) {
    return {
      kind: 'session_unavailable',
      message: `${device} no longer has this review's conversation. Run the AI review again to ask about it.`,
    };
  }
  return { kind: 'failed', message: describe(tool, device, exitCode, text) };
}

function describe(tool: Tool, device: string, exitCode: number, text: string) {
  const { failures } = tool;
  const name = reviewToolNames[tool.tool];
  if (exitCode === boxExits.noBox || (tool.boxed && /^bwrap: /m.test(text))) {
    return needsBox(name, device);
  }
  if (exitCode === boxExits.signedOut) return needsSignIn(tool, device);
  if (exitCode === programNotFound) {
    return `${name} was not found on ${device}. Install it there and try again.`;
  }
  // First, as some also say to sign in to another account.
  if (failures.noAllowance.test(text)) {
    return `${name} has no allowance left on ${device}. It said: ${text}`;
  }
  if (failures.signedOut.test(text)) {
    const signIn = `${name} is not signed in on ${device}. Run ${failures.signIn} there, sign in, and try again.`;
    return tool.boxed
      ? `${signIn} One that the system's keyring keeps can't be used for reviews (use: DBUS_SESSION_BUS_ADDRESS= ${failures.signIn}).`
      : signIn;
  }
  if (failures.tooOld.test(text)) {
    return `The version of ${name} on ${device} can't be used for reviews. Run ${failures.update} there and try again. It said: ${text}`;
  }
  return text === '' ? `${name} stopped on ${device} without saying why.` : `${name} said: ${text}`;
}

export const needsBox = (name: string, device: string) =>
  `${name} can only review inside a sandbox, which needs Linux with Perl and a working Bubblewrap. ${device} doesn't have that.`;

export function needsSignIn({ tool, failures, boxed }: Tool, device: string): string {
  const found = `No sign-in of ${reviewToolNames[tool]} was found on ${device}. Run ${failures.signIn} there.`;
  return boxed
    ? `${found} One that the system's keyring keeps can't be used for reviews (use: DBUS_SESSION_BUS_ADDRESS= ${failures.signIn}).`
    : found;
}

export function keyringSignInOnly({ tool, failures }: Tool, device: string): string {
  return `${reviewToolNames[tool]} is signed in through the system keyring on ${device} (ready for agents). For sandboxed AI reviews, store a file sign-in once with: DBUS_SESSION_BUS_ADDRESS= ${failures.signIn}`;
}

export function explainOverdue(tool: Tool, device: string, limitMs: number): ReviewEngineProblem {
  const unit = limitMs < 60_000 ? 'second' : 'minute';
  const length = new Intl.NumberFormat('en', { style: 'unit', unit, unitDisplay: 'long' });
  const time = length.format(Math.round(limitMs / (unit === 'second' ? 1_000 : 60_000)));
  const name = reviewToolNames[tool.tool];
  const message = `${name} was still busy on ${device} after ${time}, so it was stopped. Try again.`;
  return { kind: 'failed', message };
}
