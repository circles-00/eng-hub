import type { MachineAccess, MachineProblem } from '../ports/machine-access';
import { refused } from '../result';

type Named = Pick<MachineAccess, 'device' | 'login'>;

const texts: Record<MachineProblem, (machine: Named) => string> = {
  no_network: () =>
    'Tailscale is not running where the hub runs. Start it and sign in, then try again.',
  unknown_device: ({ device }) =>
    `${device} is not on your Tailscale network. It may have been renamed or removed there.`,
  not_this_computer: ({ device }) =>
    `The hub used to run on ${device}, and no longer does. Remove it here and add it again.`,
  no_answer: ({ device }) =>
    `${device} does not answer. Wake it and check that Tailscale is connected. If it is awake, its firewall may block SSH.`,
  ssh_off: ({ device }) => `${device} is awake, but SSH is turned off there.`,
  identity_changed: ({ device }) =>
    `${device} shows another identity than the one you confirmed, so the hub did not connect. After a new installation this is expected. Otherwise another machine may be posing as it.`,
  access_refused: ({ device, login }) =>
    `${device} does not let the hub in as ${login?.user ?? 'this user'}. Run the setup command there as that user.`,
  took_too_long: ({ device }) => `${device} took too long. It may have gone to sleep. Try again.`,
  too_much_output: ({ device }) => `This is too large to read from ${device}.`,
  no_such_folder: ({ device }) => `This folder does not exist on ${device}.`,
  folder_is_link: ({ device }) =>
    `The hub's folder ~/.local/share/eng-system on ${device} contains a link to another place. Nothing was written. Replace the link with a folder.`,
  failed: ({ device }) => `${device} did not do what the hub asked. Nothing was changed there.`,
};

export function machineProblemText(problem: MachineProblem, machine: Named): string {
  return texts[problem](machine);
}

export function refusedByMachine(problem: MachineProblem, machine: Named) {
  return refused('unavailable', machineProblemText(problem, machine));
}

export function noSuchMachine() {
  return refused('not_found', 'This machine does not exist in this workspace.');
}
