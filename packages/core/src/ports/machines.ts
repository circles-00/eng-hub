import type { Device, DeviceList, MachineCheck } from '@eng/contracts';
import type { Branches } from './branches';
import type { MachineAccess, MachineResult } from './machine-access';
import type { WorkingCopies } from './working-copies';

export interface Command {
  program: string;
  args?: readonly string[];
  /** Others on the machine can see these while it runs, as they can see `args`. Never a secret. */
  env?: Readonly<Record<string, string>>;
  /** Relative to the home folder, which is also where it runs without this. */
  folder?: string;
}

export interface CommandResult {
  exitCode: number;
  output: Uint8Array<ArrayBuffer>;
  /** The end of what it wrote to its error output. */
  errors: string;
}

export interface RunningCommand {
  output: ReadableStream<Uint8Array>;
  write(input: string | Uint8Array): Promise<void>;
  endInput(): void;
  /** Never rejects. */
  ended: Promise<MachineResult<Omit<CommandResult, 'output'>>>;
  stop(): void;
}

export interface FolderFile {
  /** Relative, with `/` between its parts. */
  path: string;
  content: Uint8Array<ArrayBuffer>;
}

/** A device on one of the hub's networks. */
export interface FoundDevice extends Omit<Device, 'added'> {
  /** The key that its SSH server showed. Null when it was not asked. */
  hostKey: string | null;
}

export interface FoundDevices extends Omit<DeviceList, 'devices' | 'suggestedUser'> {
  devices: FoundDevice[];
}

export type TailscaleState = DeviceList['tailscale'];

/** Finds machines on Tailscale and on the local network. */
export interface MachineDirectory {
  /**
   * `search` looks through the local network. Without it, only what was last found there counts.
   * `saved` machines help to recognise a device on both networks that is off on one of them.
   */
  list(options?: {
    search?: boolean;
    saved?: readonly Pick<MachineAccess, 'device' | 'login'>[];
  }): Promise<FoundDevices>;
  /** Whether it is reachable now. With a login, that is only so when it shows its pinned key. */
  answers(machine: MachineAccess): Promise<boolean>;
  /** Forgets that it refused the hub, for when the user has changed something there. */
  tryAgain(machine: MachineAccess): void;
  /** The key that its SSH server shows now. Nothing has proven yet that it is the right one. */
  readIdentity(
    machine: Pick<MachineAccess, 'device' | 'login'>,
  ): Promise<MachineResult<{ hostKey: string; fingerprint: string; device: FoundDevice }>>;
}

/** Works on one machine. Everything has a time limit, so a sleeping one never blocks the hub. */
export interface MachineExecutor {
  run(
    machine: MachineAccess,
    command: Command & {
      input?: string | Uint8Array<ArrayBuffer>;
      timeoutMs?: number;
      largestOutput?: number;
    },
  ): Promise<MachineResult<CommandResult>>;
  /** For what keeps going. It has no time limit of its own. */
  stream(machine: MachineAccess, command: Command): Promise<MachineResult<RunningCommand>>;
  /**
   * Replaces a folder inside the hub's own folder on the machine, all at once. Files that start
   * with `#!` can be run.
   */
  writeFolder(
    machine: MachineAccess,
    place: string,
    files: readonly FolderFile[],
  ): Promise<MachineResult<void>>;
  /** Links and special files are left out, and counted. */
  readFolder(
    machine: MachineAccess,
    folder: string,
    limits: { files: number; bytes: number },
  ): Promise<MachineResult<{ files: FolderFile[]; leftOut: number }>>;
  /** Drops the kept connection. The next command makes a new one. */
  disconnect(machine: MachineAccess): void;
}

/** Looks around on a machine and changes nothing. */
export interface MachineSurvey {
  /**
   * `claudeFolder` is relative to the home folder. Null for the machine's own Claude settings.
   * The answer's `system` is null when the machine did not tell.
   */
  check(
    machine: MachineAccess,
    options: { system: string; claudeFolder: string | null },
  ): Promise<{ system: string | null; parts: MachineCheck['parts'] }>;
  /** Skill folders directly inside a folder, or the folder itself. */
  skills(machine: MachineAccess, folder: string): Promise<MachineResult<string[]>>;
  repositories(machine: MachineAccess, folder: string): Promise<MachineResult<FoundRepository[]>>;
}

export interface FoundRepository {
  path: string;
  /** Where `origin` leads. Null without one. */
  remote: string | null;
  branch: string | null;
}

export interface Machines {
  readonly directory: MachineDirectory;
  readonly executor: MachineExecutor;
  readonly survey: MachineSurvey;
  readonly workingCopies: WorkingCopies;
  readonly branches: Branches;
  /** For the user to run on a new machine, so that it lets the hub in. */
  readonly setupScript: string;
}
