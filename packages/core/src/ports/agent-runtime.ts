import type {
  AgentCommand,
  AgentPermissions,
  AgentQuestion,
  AgentSettings,
  AgentTool,
  Arrangement,
  ConversationItem,
  SessionDetails,
  SessionTelemetry,
} from '@eng/contracts';
import type { MachineAccess, MachineProblem } from './machine-access';

/** Where agents run on a machine. */
export interface AgentHost {
  machine: MachineAccess;
  /** Belongs to one workspace alone. Null for what was started there without the hub. */
  session: string | null;
}

export interface AgentLaunch {
  agentId: string;
  tool: AgentTool;
  /**
   * The tool's own name for the conversation. It goes on when the machine has it. Null when the
   * tool has yet to name it.
   */
  conversation: string | null;
  /** What a new conversation starts with. */
  prompt: string;
  permissions: AgentPermissions;
  /** Null leaves it to the tool. */
  model: string | null;
  /** The full path it works in. */
  folder: string;
  /** This and the next two start at the home folder. What the workspace keeps there. */
  workspaceFolder: string;
  /** The synced rules and skills. */
  library: string;
  /** Null for the machine's own Claude settings. */
  claudeFolder: string | null;
  /** The tool is told to refuse pushing and the programs of GitHub and GitLab, as far as it can. */
  staysLocal: boolean;
  /**
   * What it is told beside the synced rules at every start, and not in the conversation, so that it
   * also holds in one that begins later.
   */
  standingRule: string | null;
  /**
   * The hub's own MCP server, which is the only one it gets. The token must show in no list of
   * processes and no repository. Null when that machine can't reach the hub.
   */
  hubTools: { address: string; token: string } | null;
}

/** Says where to read a conversation. */
export interface ConversationPlace {
  tool: AgentTool;
  id: string;
  /** The full path the agent works in. */
  folder: string;
  /** Claude's own folder, from the home folder or as a full path. Null for the usual one. */
  claudeFolder: string | null;
}

/** What says how an agent is set up. */
export interface AgentSetup extends Omit<ConversationPlace, 'id'> {
  /** Null until it has a conversation. */
  conversation: string | null;
  /** The synced rules and skills that it was started with, from the home folder. */
  library: string | null;
}

/** `unclear`: it runs, and what it shows is none of the others. */
export type AgentActivity = 'working' | 'asking' | 'waiting' | 'unclear';

export interface SeenAgent {
  activity: AgentActivity;
  /** Another number after every change of its activity, also after those that nobody saw. */
  turn: number;
  /** In its own words, so untrusted. */
  doing: string | null;
  tool: AgentTool;
  /** The full path it works in. */
  folder: string;
  startedAt: string;
  /** Null until it has one, or when it can't be told. */
  conversation: Pick<ConversationPlace, 'id' | 'claudeFolder'> | null;
}

/** All agents that run, by ID, or why they can't be seen. */
export type AgentSighting =
  { ok: true; agents: ReadonlyMap<string, SeenAgent> } | { ok: false; problem: MachineProblem };

export type AgentProblem =
  | { kind: 'machine'; problem: MachineProblem }
  /** The program that keeps agents running can't be started there. */
  | { kind: 'no_runner' }
  | { kind: 'no_tool'; tool: AgentTool }
  /** It ended right after it was started. `said` is the end of what it showed, untrusted. */
  | { kind: 'ended_at_once'; tool: AgentTool; said: string }
  /** The tool's connections to other services could not be switched off, so it was not started. */
  | { kind: 'not_isolated'; tool: AgentTool }
  /** The agent does not run. */
  | { kind: 'not_running' }
  /** It asked something, so a prompt would answer that. */
  | { kind: 'asking' }
  /** It shows something unknown, and a prompt could press any button there. */
  | { kind: 'unclear' }
  /** Someone left its box set to run a shell command, which a prompt would become. */
  | { kind: 'in_shell' }
  /** Its box holds something that the hub did not type, which a prompt would join. */
  | { kind: 'has_text' }
  /** It shows something that a command opened, which would take a prompt for keys. */
  | { kind: 'showing' }
  /** It is at work by now, so nothing was sent. */
  | { kind: 'working' }
  /** The connection broke while a prompt was sent, so it may have arrived. */
  | { kind: 'unsure' }
  /** Its mode is still what it was. */
  | { kind: 'not_changed' }
  /** On the way to that mode it would do anything unasked for a moment. */
  | { kind: 'passes_anything' }
  /** It did not take the prompt, and nothing of it was left there. */
  | { kind: 'not_taken' }
  /** It asks something else by now, or nothing. */
  | { kind: 'other_question' }
  /** That background shell or subagent is not in this conversation. */
  | { kind: 'not_found' }
  /** This tool does not let the hub stop a background shell directly. */
  | { kind: 'cannot_stop' }
  /** No shell can start in that folder. */
  | { kind: 'no_folder' };

export type AgentResult<Value> = { ok: true; value: Value } | { ok: false; problem: AgentProblem };

export interface TerminalSize {
  columns: number;
  rows: number;
}

export interface TerminalScreen extends TerminalSize {
  /** The whole screen, instead of only what changed on it. The first one is. */
  full: boolean;
  /** For a terminal to draw. Untrusted. */
  text: string;
}

export interface AgentTerminal {
  /** It is followed by a full screen, also when the size stays the same. */
  resize(size: TerminalSize): void;
  /** Key presses, as a terminal sends them. */
  press(keys: string): void;
  /** Text that presses no keys, whatever is in it. */
  paste(text: string): void;
  /** Settles when it is over, whoever ended it. */
  closed: Promise<void>;
  close(): void;
}

export interface SeenTerminal {
  /** Of the agent or the shell. */
  id: string;
  kind: 'agent' | 'shell';
  /** The full path. For a shell the one that it is in now. Untrusted. */
  folder: string;
  /** The program that a shell runs now. Untrusted. Null while it waits, and for agents. */
  running: string | null;
}

/** What is known of a conversation: all of it, or why it can't be read now. */
export type ConversationSighting =
  | { ok: true; items: readonly ConversationItem[]; details?: SessionDetails }
  | { ok: false; problem: { kind: 'machine'; problem: MachineProblem } | { kind: 'unreadable' } };

export interface FollowedConversation {
  /** Tells what the agent does now, which says when there is something new to read. */
  agentIs(activity: AgentActivity | 'ended'): void;
  stop(): void;
}

/** Plugs into agents that run on machines by themselves, whether or not anybody watches. */
export interface AgentRuntime {
  /** Does nothing when the agent already runs. */
  start(host: AgentHost, launch: AgentLaunch): Promise<AgentResult<void>>;
  /** Ends it at once. One that doesn't run is fine too. */
  stop(host: AgentHost, agentId: string): Promise<AgentResult<void>>;
  /**
   * Sends it to one that waits. Returns what a command only wrote on the screen, and null when the
   * conversation has that or there is nothing.
   */
  prompt(host: AgentHost, agentId: string, text: string): Promise<AgentResult<string | null>>;
  /**
   * Sends these in their order, also in the middle of what it does. `taken` says how many of them
   * it has, also when there is a problem with the next one.
   */
  steer(
    host: AgentHost,
    agentId: string,
    texts: readonly string[],
  ): Promise<{ taken: number; problem: AgentProblem | null }>;
  /** Ends what it does now, and not the agent. */
  interrupt(host: AgentHost, agentId: string): Promise<AgentResult<void>>;
  /**
   * Puts a file where an agent that runs can read it, in a folder that is only for its files, from
   * the home folder. It gets another name when there is one of that name. Returns the full path.
   */
  attach(
    host: AgentHost,
    agentId: string,
    folder: string,
    file: { name: string; content: Uint8Array },
  ): Promise<AgentResult<string>>;
  /**
   * What is in such a file, also when the agent stopped. `not_found` for a name that leads out of
   * the folder, a link, and a file that is larger or gone.
   */
  readAttachment(
    machine: MachineAccess,
    folder: string,
    wanted: { name: string; largest: number },
  ): Promise<AgentResult<Uint8Array<ArrayBuffer>>>;
  removeAttachments(machine: MachineAccess, folder: string): Promise<AgentResult<void>>;
  /** What it runs with, read without touching it. */
  settings(
    host: AgentHost,
    agentId: string,
    setup: AgentSetup,
  ): Promise<AgentResult<AgentSettings>>;
  /** Changes what it may do while it waits, for this session only, and makes sure that it did. */
  permit(
    host: AgentHost,
    agentId: string,
    permissions: AgentPermissions,
  ): Promise<AgentResult<void>>;
  /** The commands and skills that the user and the project added to its tool. */
  commands(machine: MachineAccess, setup: AgentSetup): Promise<AgentResult<AgentCommand[]>>;
  /** What it asks, or what a command shows. Null when there is nothing, or it can't be read. */
  question(host: AgentHost, agentId: string): Promise<AgentResult<AgentQuestion | null>>;
  /**
   * Presses what the key stands for only while it still shows this question, and once at most,
   * whoever else answers at the same time. Returns the words of the answer.
   */
  answer(
    host: AgentHost,
    agentId: string,
    answer: { questionId: string; key: string },
  ): Promise<AgentResult<string>>;
  /**
   * Tells what runs there now, and after that every change. It connects again by itself. Once
   * `start` or `stop` returned, nothing from before that is told.
   */
  watch(host: AgentHost, onSighting: (sighting: AgentSighting) => void): { stop(): void };
  /**
   * Any number may be open. The size of the last one counts, except for one that was started without
   * the hub, which keeps its own.
   */
  openTerminal(
    host: AgentHost,
    agentId: string,
    size: TerminalSize,
    onScreen: (screen: TerminalScreen) => void,
  ): Promise<AgentResult<AgentTerminal>>;
  /** Those of the hub, the oldest first, and how they were arranged. None where nothing runs. */
  terminals(host: AgentHost): Promise<
    AgentResult<{
      terminals: SeenTerminal[];
      /** Null while nothing was kept. */
      arrangement: Arrangement | null;
      /** Of the arrangement. */
      version: number;
    }>
  >;
  /** Keeps it on the machine. False, and nothing is kept, when another came after `version`. */
  arrange(
    host: AgentHost,
    arrangement: Arrangement,
    version: number,
  ): Promise<AgentResult<boolean>>;
  /**
   * Opens a shell that `openTerminal` reaches by this ID. Does nothing when there is one. Null for
   * the home folder.
   */
  openShell(host: AgentHost, id: string, folder: string | null): Promise<AgentResult<void>>;
  /** All that would end with these shells, by ID. Only those that run something. Untrusted. */
  runningIn(host: AgentHost, ids: readonly string[]): Promise<AgentResult<Map<string, string[]>>>;
  /** Ends it with all that runs in it. Never an agent. One that isn't there is fine too. */
  closeShell(host: AgentHost, id: string): Promise<AgentResult<void>>;
  /**
   * Ends what an earlier version of the hub started with this conversation, which only its own
   * runner could see.
   */
  endEarlier(machine: MachineAccess, conversation: string): Promise<AgentResult<void>>;
  /** Reads what the tool itself keeps of a conversation, so it needs no agent that runs. */
  follow(
    machine: MachineAccess,
    place: ConversationPlace,
    onSighting: (sighting: ConversationSighting) => void,
  ): FollowedConversation;
  /** Reads live or recent output of one background shell in this conversation. */
  readShellOutput(
    machine: MachineAccess,
    place: ConversationPlace,
    shellId: string,
  ): Promise<AgentResult<{ output: string; cut: boolean }>>;
  /** Stops a running background shell in this conversation. */
  stopShell(
    machine: MachineAccess,
    place: ConversationPlace,
    shellId: string,
  ): Promise<AgentResult<void>>;
  /** Reads a subagent's own conversation from beside this conversation. */
  readSubagent(
    machine: MachineAccess,
    place: ConversationPlace,
    subagentId: string,
  ): Promise<AgentResult<{ items: ConversationItem[]; telemetry: SessionTelemetry | null }>>;
}
