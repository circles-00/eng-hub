import type { ReviewEngineProblem } from '@eng/core';

const programNotFound = 127;

/** What went wrong, from Claude's own words, and what the user can do about it. */
export function explainFailure(
  device: string,
  exitCode: number,
  said: string,
): ReviewEngineProblem {
  const text = said.trim();
  if (/no conversation found/i.test(text)) {
    return {
      kind: 'session_unavailable',
      message: `${device} no longer has this review's conversation. Run the AI review again to ask about it.`,
    };
  }
  return { kind: 'failed', message: describe(device, exitCode, text) };
}

function describe(device: string, exitCode: number, text: string): string {
  if (/\/login|authentication_failed|failed to authenticate/i.test(text)) {
    return `Claude is not signed in on ${device}. Run claude there, sign in, and try again.`;
  }
  if (/hit your .*limit|limit reached|usage credits|credit balance/i.test(text)) {
    return `Claude has no allowance left on ${device}. It said: ${text}`;
  }
  if (exitCode === programNotFound) {
    return `Claude Code was not found on ${device}. Install it there and try again.`;
  }
  if (/unknown option/i.test(text)) {
    return `Claude Code on ${device} is too old for reviews. Run claude update there and try again.`;
  }
  return text === '' ? `Claude stopped on ${device} without saying why.` : `Claude said: ${text}`;
}

export function explainOverdue(device: string, limitMs: number): ReviewEngineProblem {
  const unit = limitMs < 60_000 ? 'second' : 'minute';
  const length = new Intl.NumberFormat('en', { style: 'unit', unit, unitDisplay: 'long' });
  const time = length.format(Math.round(limitMs / (unit === 'second' ? 1_000 : 60_000)));
  const message = `Claude was still busy on ${device} after ${time}, so it was stopped. Try again.`;
  return { kind: 'failed', message };
}
