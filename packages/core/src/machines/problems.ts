import type { MachineAccess, MachineProblem } from '../ports/machine-access';
import { refused } from '../result';

type Named = Pick<MachineAccess, 'device' | 'login'>;

const texts: Record<MachineProblem, (machine: Named) => string> = {
  no_network: ({ device }) =>
    `${device} is not on the local network, and Tailscale is not running where the hub runs. Start Tailscale and sign in, or bring both computers onto the same network.`,
  unknown_device: ({ device }) =>
    `No device called ${device} was found on Tailscale or the local network. Check the name, or use its address.`,
  not_private: ({ device }) =>
    `${device} is outside your own networks. The hub only connects to devices on Tailscale or on the local network.`,
  this_computer: ({ device }) =>
    `${device} is the computer that the hub runs on. Add it from the list, as it needs no sign-in.`,
  not_this_computer: ({ device }) =>
    `The hub used to run on ${device}, and no longer does. Remove it here and add it again.`,
  no_answer: ({ device }) =>
    `${device} does not answer. Wake it and check that it is on Tailscale or on the same network as the hub. If it is, its firewall may block SSH. If it has a new address, Check again looks for it.`,
  turned_away: ({ device }) =>
    `${device} is awake, but its SSH server refuses the hub for a while, because of too many sign-ins that failed. This ends by itself within 10 minutes.`,
  ssh_off: ({ device }) => `${device} is awake, but SSH is turned off there.`,
  identity_changed: ({ device }) =>
    `${device} shows another identity than the one you confirmed, so the hub did not connect. After a new installation this is expected. Otherwise another machine has its name or address, or is posing as it.`,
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
