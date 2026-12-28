import type { Device, MachineCheck } from '@eng/contracts';
import type { WorkingCopies } from './working-copies';

/** Why a machine did not do what it was asked. The words for the user are made in `core`. */
export type MachineProblem =
  /** The hub's own Tailscale is missing, stopped or signed out. */
  | 'no_network'
  /** Tailscale doesn't list a device with this name. */
  | 'unknown_device'
  /** Kept as the hub's own computer, which it no longer is. */
  | 'not_this_computer'
  | 'no_answer'
  /** The machine answers, and has no SSH server. */
  | 'ssh_off'
  /** Its host key is not the pinned one. */
  | 'identity_changed'
  /** The SSH server refuses the hub's key for this user. */
  | 'access_refused'
  | 'took_too_long'
  | 'too_much_output'
  | 'no_such_folder'
  /** A link stands where the hub keeps its own files. */
  | 'folder_is_link'
  /** The machine ran the hub's commands, and one failed or answered something unexpected. */
  | 'failed';

export type MachineResult<Value> =
  { ok: true; value: Value } | { ok: false; problem: MachineProblem };

/** What is needed to work on a machine. */
export interface MachineAccess {
  id: string;
  /** Its name on the Tailscale network. */
  device: string;
  /** Null for the hub's own computer, where commands run directly. */
  login: { user: string; hostKey: string } | null;
}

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

export interface ForwardedSocket {
  /** A socket on the hub that leads to the one on the machine. */
  path: string;
  /** Settles when the connection is gone, whoever ended it. */
  closed: Promise<void>;
  close(): void;
}

export interface FolderFile {
  /** Relative, with `/` between its parts. */
  path: string;
  content: Uint8Array<ArrayBuffer>;
}

/** Finds machines on the user's Tailscale network. Addresses never come out of it. */
export interface MachineDirectory {
  list(): Promise<MachineResult<Device[]>>;
  /** Whether it is awake and connected. */
  answers(device: string): Promise<boolean>;
  /** The key that its SSH server shows now. Nothing has proven yet that it is the right one. */
  readIdentity(device: string): Promise<MachineResult<{ hostKey: string; fingerprint: string }>>;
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
  /** `path` is relative to the home folder. */
  forwardSocket(machine: MachineAccess, path: string): Promise<MachineResult<ForwardedSocket>>;
  /** Drops the kept connection. The next command makes a new one. */
  disconnect(machine: MachineAccess): void;
}

/** Looks around on a machine and changes nothing. */
export interface MachineSurvey {
  /** `claudeFolder` is relative to the home folder. Null for the machine's own Claude settings. */
  check(
    machine: MachineAccess,
    options: { system: string; claudeFolder: string | null },
  ): Promise<MachineCheck['parts']>;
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
  /** For the user to run on a new machine, so that it lets the hub in. */
  readonly setupScript: string;
}
