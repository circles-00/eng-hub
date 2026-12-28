import type { AgentPermissions, AgentQuestion } from '@eng/contracts';
import type { MachineAccess, MachineProblem } from './machine-access';

/** Where a workspace keeps its agents running on a machine. Folders start at the home folder. */
export interface AgentHost {
  machine: MachineAccess;
  /** Belongs to this workspace alone. */
  session: string;
  folder: string;
}

export interface AgentLaunch {
  agentId: string;
  /** Claude's own name for the conversation, a UUID. It goes on when the machine has it. */
  conversation: string;
  /** What a new conversation starts with. */
  prompt: string;
  permissions: AgentPermissions;
  /** The full path it works in. */
  folder: string;
  /** The synced rules and skills, from the home folder. */
  library: string;
  /** From the home folder. Null for the machine's own Claude settings. */
  claudeFolder: string | null;
}

/** `unclear`: it runs, and what it shows is none of the others. */
export type AgentActivity = 'working' | 'asking' | 'waiting' | 'unclear';

export interface SeenAgent {
  activity: AgentActivity;
  /** Another number after every change of its activity, also after those that nobody saw. */
  turn: number;
  /** In its own words, so untrusted. */
  doing: string | null;
}

/** All agents that run, by ID, or why they can't be seen. */
export type AgentSighting =
  { ok: true; agents: ReadonlyMap<string, SeenAgent> } | { ok: false; problem: MachineProblem };

export type AgentProblem =
  | { kind: 'machine'; problem: MachineProblem }
  /** The program that keeps agents running can't be started there. */
  | { kind: 'no_runner' }
  | { kind: 'no_claude' }
  /** Claude ended right after it was started, and what it said is gone. */
  | { kind: 'ended_at_once' }
  /** The agent does not run. */
  | { kind: 'not_running' }
  /** It asked something, so a prompt would answer that. */
  | { kind: 'asking' }
  /** It shows something unknown, and a prompt could press any button there. */
  | { kind: 'unclear' }
  /** It asks something else by now, or nothing. */
  | { kind: 'other_question' };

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
  /** Lines to go back, or forward when below zero. */
  scroll(lines: number): void;
  /** Settles when it is over, whoever ended it. */
  closed: Promise<void>;
  close(): void;
}

/** Keeps agents running on machines while nobody watches. */
export interface AgentRuntime {
  /** Does nothing when the agent already runs. */
  start(host: AgentHost, launch: AgentLaunch): Promise<AgentResult<void>>;
  /** Ends it at once. One that doesn't run is fine too. */
  stop(host: AgentHost, agentId: string): Promise<AgentResult<void>>;
  prompt(host: AgentHost, agentId: string, text: string): Promise<AgentResult<void>>;
  /** Null when it asks nothing that can be answered with one of a few keys. */
  question(host: AgentHost, agentId: string): Promise<AgentResult<AgentQuestion | null>>;
  /** Presses the key only while it still asks this question. Returns the words of the answer. */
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
  /** Takes the terminal over from any earlier one of the same agent. */
  openTerminal(
    host: AgentHost,
    agentId: string,
    size: TerminalSize,
    onScreen: (screen: TerminalScreen) => void,
  ): Promise<AgentResult<AgentTerminal>>;
}
