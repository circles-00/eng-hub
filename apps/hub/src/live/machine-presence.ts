import type { Machines, WorkspaceContexts } from '@eng/core';
import type { Logger } from '../logger';
import type { LiveSockets } from './live-sockets';

/**
 * With the 5 s a sleeping machine is given to answer, asked twice, a change shows within 18 s.
 * MA-6 allows 30 s.
 */
const everyMs = 8_000;
/** Older than this, it says nothing about now. */
const staleMs = 30_000;

interface Options {
  machines: Machines;
  contexts: WorkspaceContexts;
  live: LiveSockets;
  logger: Logger;
  everyMs?: number;
}

/** Asks machines whether they are awake, while someone looks at a workspace that has them. */
export function watchMachines({ machines, contexts, live, logger, ...options }: Options) {
  const seen = new Map<string, { online: boolean; at: number }>();
  /** Of every workspace that is looked at: the wait for the next time, or none while asking. */
  const waits = new Map<string, Timer | undefined>();
  let stopped = false;

  live.whenFirstOpens((workspaceId) => {
    const isAsking = waits.has(workspaceId) && waits.get(workspaceId) === undefined;
    if (isAsking) return;
    clearTimeout(waits.get(workspaceId));
    void look(workspaceId);
  });

  async function look(workspaceId: string): Promise<void> {
    waits.set(workspaceId, undefined);
    try {
      const listed = contexts.open(workspaceId).machines.list();
      const online = await Promise.all(
        listed.map(async (machine) => {
          const wasOnline = seen.get(machine.device)?.online;
          // One lost packet is not a machine that went to sleep.
          const answers =
            (await machines.directory.answers(machine.device)) ||
            (wasOnline === true && (await machines.directory.answers(machine.device)));
          seen.set(machine.device, { online: answers, at: performance.now() });
          // Commands would otherwise wait on a connection that is gone.
          if (wasOnline && !answers) machines.executor.disconnect(machine);
          return [machine.id, answers] as const;
        }),
      );
      live.send(workspaceId, { type: 'machines_online', online: Object.fromEntries(online) });
    } catch (error) {
      logger.error({ err: error, workspace: workspaceId }, 'could not ask the machines');
    }
    if (stopped || !live.isOpen(workspaceId)) {
      waits.delete(workspaceId);
      return;
    }
    waits.set(
      workspaceId,
      setTimeout(() => void look(workspaceId), options.everyMs ?? everyMs),
    );
  }

  return {
    isOnline(device: string): boolean | null {
      const last = seen.get(device);
      return last && performance.now() - last.at < staleMs ? last.online : null;
    },
    stop() {
      stopped = true;
      for (const wait of waits.values()) clearTimeout(wait);
    },
  };
}
