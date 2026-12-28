import type { ReviewModel, ReviewTool } from '@eng/contracts';
import type { FolderFile, ReviewRun } from '@eng/core';

/** What a tool has said so far. */
export interface Outcome {
  sessionId: string | null;
  model: string | null;
  /** The review, still to be checked. */
  structuredOutput: unknown;
  resultText: string | null;
  /** What it said went wrong. Null when nothing did. */
  error: string | null;
}

export interface Report {
  onProgress?: ((step: string) => void) | undefined;
  onChunk?: ((chunk: string) => void) | undefined;
}

export type Fields = Record<string, unknown>;

/** Gets each JSON object that the tool writes, and returns what it learned from it. */
export type EventReader = (event: Fields) => Partial<Outcome>;

/** One run of a tool, for a review or for a question about one. */
export interface Job {
  run: ReviewRun;
  home: string;
  checkout: string;
  library: string;
  prompt: string;
  /** Null for an answer in words. */
  schema: object | null;
  /** The conversation to go on with. */
  sessionId: string | null;
}

/** Words by which a tool tells what went wrong, and what the user can do about it. */
export interface Failures {
  signedOut: RegExp;
  noAllowance: RegExp;
  noSession: RegExp;
  tooOld: RegExp;
  signIn: string;
  update: string;
}

interface AnyTool {
  tool: ReviewTool;
  program: string;
  failures: Failures;
  /** How the prompt names the ways to look at the code. */
  readers: string;
  openReader(report: Report, checkout: string): EventReader;
  /** Its own list of models. Without a command it is always the same. */
  models: ReviewModel[] | { args: string[]; read(output: string): ReviewModel[] };
}

/** Holds itself to the limits of a review, with options that decision 0014 tried out. */
export interface SelfLimitedTool extends AnyTool {
  boxed: false;
  args(job: Job): string[];
  env(job: Job): Record<string, string>;
}

export interface BoxedLaunch {
  args: string[];
  input: string;
  /** Its settings, by path from its home folder, where it can't change them. */
  settings: Record<string, string>;
}

/** Runs in a box, without tools of its own. See `box.ts`. */
export interface BoxedTool extends AnyTool {
  boxed: true;
  /** The file with its sign-in, from the home folder. Only the tool itself opens it. */
  signInFile: string;
  /** A file that marks the folder two above the program as belonging to it. Null for one program. */
  packageFile: string | null;
  /** The limits were tried out with this version. */
  oldestVersion: string;
  launch(job: Job, box: { reader: string[]; folder: string; instructions: string }): BoxedLaunch;
}

export type Tool = SelfLimitedTool | BoxedTool;

export const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const textOf = (value: unknown) => (typeof value === 'string' && value ? value : null);

export const textFile = (path: string, text: string): FolderFile => ({
  path,
  content: new TextEncoder().encode(text),
});

/** What the user sees of a look at the code, whichever tool does it. */
export function describeRead(name: string, input: Fields, checkout: string): string | null {
  const show = (key: string) =>
    (textOf(input[key]) ?? '').replace(`${checkout}/`, '').slice(0, 200);
  switch (name) {
    case 'read_file':
      return `Reading ${show('path')}`;
    case 'search_files':
      return `Searching for ${show('pattern')}`;
    case 'list_files':
      return `Looking for ${show('glob') || show('path') || 'files'}`;
    default:
      return null;
  }
}
