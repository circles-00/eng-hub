import type { Machine, MachineCheck, MachinePart } from '@eng/contracts';
import { StatusMark } from '@eng/ui';

export function OnlineMark({ online }: Pick<Machine, 'online'>) {
  if (online === null) return <StatusMark kind="idle">Not known yet</StatusMark>;
  return online ? (
    <StatusMark kind="success">Online</StatusMark>
  ) : (
    <StatusMark kind="off">Offline</StatusMark>
  );
}

export const partNames: Record<MachinePart['part'], string> = {
  ssh: 'SSH',
  git: 'Git',
  runner: 'Agent runner',
  claude: 'Claude',
};

const states: Record<MachinePart['state'], [Parameters<typeof StatusMark>[0]['kind'], string]> = {
  ready: ['success', 'Ready'],
  missing: ['attention', 'Not installed'],
  outdated: ['attention', 'Too old'],
  signed_out: ['attention', 'Not signed in'],
  failed: ['failure', 'Problem'],
  not_checked: ['idle', 'Not checked'],
};

export function PartMark({ state }: Pick<MachinePart, 'state'>) {
  const [kind, text] = states[state];
  return <StatusMark kind={kind}>{text}</StatusMark>;
}

export function summarise(check: MachineCheck | null): string {
  if (!check) return 'Not checked yet';
  const wrong = check.parts.filter(({ state }) => state !== 'ready');
  const [first] = wrong;
  if (!first) return 'Ready for agents';
  if (first.part === 'ssh') return "The hub can't sign in";
  return `To fix: ${wrong.map(({ part }) => partNames[part]).join(', ')}`;
}

/** Names a machine as the user knows it, with whom the hub signs in as. */
export const signInName = ({ login }: Pick<Machine, 'login'>) =>
  login ? `Signs in as ${login.user}` : "The hub's own computer";

/** Tailscale writes most of them in small letters. */
export const systemName = (system: string) =>
  system === ''
    ? 'Not known yet'
    : ({ linux: 'Linux', windows: 'Windows', android: 'Android' }[system] ?? system);
