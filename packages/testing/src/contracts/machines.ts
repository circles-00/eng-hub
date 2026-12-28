import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { MachineAccess, MachineResult, Machines } from '@eng/core';

/** A network with the hub's own computer, called `hub`, and one other, called `laptop`. */
export interface MachinesUnderTest {
  machines: Machines;
  user: string;
  letHubIn(): Promise<unknown>;
  sleep(): Promise<unknown>;
  wake(): Promise<unknown>;
  changeIdentity(): Promise<unknown>;
  stop(): Promise<unknown>;
}

export function testMachines(create: () => Promise<MachinesUnderTest>) {
  describe('Machines', () => {
    let network: MachinesUnderTest;
    const hub: MachineAccess = { id: 'own', device: 'hub', login: null };
    const unknown = (device: string) => ({ id: 'new', device, login: null });
    const files = [{ path: 'a/b.md', content: new TextEncoder().encode('text') }];
    const limits = { files: 10, bytes: 1_000 };

    beforeAll(async () => {
      network = await create();
    });
    afterAll(() => network.stop());

    async function laptop(): Promise<MachineAccess> {
      const { hostKey } = value(await network.machines.directory.readIdentity(unknown('laptop')));
      return { id: 'laptop', device: 'laptop', login: { user: network.user, hostKey } };
    }

    test('lists the devices and tells which one is the hub', async () => {
      const devices = (await network.machines.directory.list()).devices;
      expect(devices.map(({ name, isHub }) => [name, isHub])).toEqual([
        ['hub', true],
        ['laptop', false],
      ]);
      expect(await network.machines.directory.answers(await laptop())).toBe(true);
      expect(await network.machines.directory.answers(unknown('nobody'))).toBe(false);
      expect(await network.machines.directory.readIdentity(unknown('hub'))).toMatchObject({
        problem: 'this_computer',
      });
    });

    test('works on a machine only once it lets the hub in', async () => {
      const { writeFolder, readFolder } = network.machines.executor;
      const machine = await laptop();
      expect(await writeFolder(machine, 'acme/library', files)).toEqual({
        ok: false,
        problem: 'access_refused',
      });
      await network.letHubIn();
      network.machines.directory.tryAgain(machine);
      value(await writeFolder(machine, 'acme/library', files));
      const folder = '~/.local/share/eng-system/acme/library';
      expect(value(await readFolder(machine, folder, limits))).toEqual({ files, leftOut: 0 });
      expect(await readFolder(machine, '~/nowhere', limits)).toMatchObject({
        problem: 'no_such_folder',
      });
      const tooMuch = await readFolder(machine, folder, { files: 10, bytes: 1 });
      expect(tooMuch).toMatchObject({ problem: 'too_much_output' });
      await expect(writeFolder(machine, '../acme', files)).rejects.toThrow('Not a path');
    });

    test('works directly on its own computer, and on no other', async () => {
      const { writeFolder } = network.machines.executor;
      value(await writeFolder(hub, 'acme/library', files));
      expect(await writeFolder({ ...hub, device: 'laptop' }, 'acme/library', files)).toEqual({
        ok: false,
        problem: 'not_this_computer',
      });
      expect(await writeFolder({ ...hub, device: 'nobody' }, 'acme/library', files)).toEqual({
        ok: false,
        problem: 'unknown_device',
      });
    });

    test('finds skills in a folder, or the folder itself', async () => {
      const { executor, survey } = network.machines;
      const skill = [{ path: 'review/SKILL.md', content: new TextEncoder().encode('x') }];
      value(await executor.writeFolder(hub, 'side/skills', skill));
      const folder = '~/.local/share/eng-system/side/skills';
      const [found, ...rest] = value(await survey.skills(hub, folder));
      expect(found).toEndWith('/.local/share/eng-system/side/skills/review');
      expect(rest).toEqual([]);
      expect(value(await survey.skills(hub, `${folder}/review`))).toEqual([found ?? '']);
    });

    test('notices sleep, and another identity', async () => {
      const { directory, executor } = network.machines;
      const machine = await laptop();
      await network.sleep();
      expect(await directory.answers(machine)).toBe(false);
      await network.wake();
      expect(await directory.answers(machine)).toBe(true);
      await network.changeIdentity();
      expect(await directory.answers(machine)).toBe(false);
      executor.disconnect(machine);
      await Bun.sleep(200);
      expect(await executor.writeFolder(machine, 'acme/library', files)).toEqual({
        ok: false,
        problem: 'identity_changed',
      });
    }, 15_000);
  });
}

function value<Value>(result: MachineResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${result.problem}`);
  return result.value;
}
