import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Machines } from '@eng/core';
import { createBranches } from './branches';
import { createDirectory } from './directory';
import { createExecutor } from './executor';
import { createHostKeys } from './host-keys';
import { readOrCreateHubKey } from './hub-key';
import { createLocalNetwork, type LocalNetworks } from './local-network';
import { createLocator } from './locator';
import { openPlaces } from './places';
import { setupScript } from './setup-script';
import { createSsh } from './ssh';
import { type AgentProgram, createSurvey } from './survey';
import { createTailscale } from './tailscale';
import { createWorkingCopies } from './working-copies';

export type { AgentProgram } from './survey';

interface Options {
  /** The private key. Made on the first start. */
  keyFile: string;
  /** For what the hub knows about machines, such as their pinned keys. */
  folder: string;
  /** The home folder of who the hub runs as. */
  home: string;
  /** The `tailscale` program. */
  tailscale: string;
  /** Where to look for devices without Tailscale. */
  localNetworks: LocalNetworks;
  /** The `avahi-resolve` program, which knows the names on the local network. */
  nameLookup: string;
  sshPort: number;
  /** False in a container, where the hub's own computer is reached like any other. */
  isOnHost: boolean;
  agents: AgentProgram;
}

export async function openMachines(options: Options): Promise<Machines & { close(): void }> {
  const publicKey = await readOrCreateHubKey(options.keyFile);
  // Sockets need short paths, and end with the hub.
  const socketFolder = mkdtempSync(join(tmpdir(), 'eng-ssh-'));
  const tailscale = createTailscale({ program: options.tailscale, isOnHost: options.isOnHost });
  const ssh = createSsh({
    keyFile: options.keyFile,
    folder: options.folder,
    socketFolder,
    port: options.sshPort,
  });
  const hostKeys = createHostKeys(options.sshPort);
  const local = createLocalNetwork({
    networks: options.localNetworks,
    nameLookup: options.nameLookup,
    hostKeys,
  });
  const places = await openPlaces(join(options.folder, 'places.json'));
  const locator = createLocator({
    tailscale,
    local,
    hostKeys,
    places,
    answersOnOpen: (machine, address) => connections.answersOnOpen(machine, address),
  });
  const { checkOwn, ...directory } = createDirectory({
    tailscale,
    local,
    hostKeys,
    places,
    locator,
    signIn: (machine) => connections.signIn(machine),
    tryAgain: (machine) => connections.tryAgain(machine),
    isOnHost: options.isOnHost,
  });
  const connections = createExecutor({ locator, checkOwn, ssh, home: options.home });
  const { executor } = connections;
  return {
    directory,
    executor,
    survey: createSurvey(executor, options.agents),
    workingCopies: createWorkingCopies(executor),
    branches: createBranches(executor),
    setupScript: setupScript(publicKey, [
      [options.agents.program, options.agents.install],
      ['claude', 'curl -fsSL https://claude.ai/install.sh | bash'],
    ]),
    close() {
      ssh.endAll();
      rmSync(socketFolder, { recursive: true, force: true });
    },
  };
}
