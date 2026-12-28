import { type FoundTool, type ReviewTool, reviewToolNames, reviewToolSchema } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, ReviewTools } from '@eng/core';
import { boxExits, tryBox } from './box';
import { explainFailure, needsBox, needsSignIn } from './failure';
import type { BoxedTool } from './tool';
import { tools, unproven, whyUnproven } from './tools';
import { machineFailed } from './worktree';

const checkTimeoutMs = 30_000;

/**
 * Of a sign-in it only looks whether the file is there. Reading or trying it could expose it, or
 * make the tool renew it. The tools get another home folder, so that they change nothing in the
 * user's. `$1` is Claude's own folder, and the rest are a program and its file in turns.
 */
const lookForTools = `
claude=$1
shift
probe=$(umask 077; mktemp -d)
trap 'rm -rf "$probe"' EXIT
while [ $# -gt 0 ]; do
  path=$(command -v "$1") version= signed_in=no
  if [ -n "$path" ]; then
    version=$(HOME=$probe CLAUDE_CONFIG_DIR=$probe "$path" --version 2>/dev/null </dev/null | head -n 1)
    file=$HOME/$2
    [ "$1" = claude ] && file=$HOME/\${claude:-.claude}/.credentials.json
    if [ -s "$file" ]; then signed_in=yes; elif [ "$(uname)" = Darwin ]; then signed_in=unknown; fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\n' "$1" "$path" "$version" "$signed_in"
  shift 2
done
`;

interface Seen {
  path: string | null;
  version: string | null;
  signedIn: boolean | null;
}

const versionIn = (text = '') => /\d+(\.\d+)+/.exec(text)?.[0] ?? null;

export function createReviewTools({ run }: Pick<MachineExecutor, 'run'>): ReviewTools {
  /** Tells why not, or null. */
  async function tryInBox(
    tool: BoxedTool,
    machine: MachineAccess,
  ): Promise<Pick<FoundTool, 'version' | 'problem'>> {
    const name = reviewToolNames[tool.tool];
    const { device } = machine;
    const tried = await run(machine, { ...tryBox(tool), timeoutMs: checkTimeoutMs });
    if (!tried.ok) return { version: null, problem: `${name} did not start on ${device} in time.` };
    const { exitCode, output, errors } = tried.value;
    const version = versionIn(new TextDecoder().decode(output));
    if (exitCode === boxExits.noBox || /^bwrap: /m.test(errors)) {
      return { version, problem: needsBox(name, device) };
    }
    if (exitCode !== 0 || !version) {
      return {
        version,
        problem: `${name} does not start inside the sandbox that reviews need. Install the version that needs no Node.js on ${device}.`,
      };
    }
    if (Bun.semver.order(version, tool.oldestVersion) >= 0) return { version, problem: null };
    return {
      version,
      problem: `Reviews need ${name} ${tool.oldestVersion} or newer. Run ${tool.failures.update} on ${device}.`,
    };
  }

  async function describeTool(
    machine: MachineAccess,
    name: ReviewTool,
    { path, version, signedIn }: Seen,
  ): Promise<FoundTool> {
    const tool = tools[name];
    const found = { tool: name, path, version, signedIn };
    if (!path) return { ...found, signedIn: null, canReview: false, problem: null };
    if (!tool) return { ...found, canReview: false, problem: whyUnproven(name) };
    const signIn = needsSignIn(tool, machine.device);
    if (!tool.boxed) {
      if (!version || Bun.semver.order(version, tool.oldestVersion) < 0) {
        return {
          ...found,
          canReview: false,
          problem: `Reviews need ${reviewToolNames[name]} ${tool.oldestVersion} or newer. Run ${tool.failures.update} on ${machine.device}.`,
        };
      }
      return { ...found, canReview: true, problem: signedIn === false ? signIn : null };
    }
    const boxed = await tryInBox(tool, machine);
    return {
      ...found,
      version: boxed.version ?? version,
      canReview: boxed.problem === null,
      problem: boxed.problem ?? (signedIn === false ? signIn : null),
    };
  }

  return {
    async find(machine, { claudeFolder }) {
      const known = reviewToolSchema.options.flatMap((name) => {
        const tool = tools[name] ?? unproven.find((other) => other.tool === name);
        return tool ? [{ name, program: tool.program, file: signInFileOf(tool) }] : [];
      });
      const words = known.flatMap(({ program, file }) => [program, file]);
      const looked = await run(machine, {
        program: '/bin/sh',
        args: ['-c', lookForTools, 'sh', claudeFolder ?? '', ...words],
        timeoutMs: checkTimeoutMs,
      });
      if (!looked.ok) return looked;
      if (looked.value.exitCode !== 0) return { ok: false, problem: 'failed' };
      const lines = new Map(
        new TextDecoder()
          .decode(looked.value.output)
          .split('\n')
          .map((line) => line.split('\t'))
          .map(([program = '', ...rest]) => [program, rest]),
      );
      const found = known.map(({ name, program }) => {
        const [path, version, signedIn] = lines.get(program) ?? [];
        return describeTool(machine, name, {
          path: path || null,
          version: versionIn(version),
          signedIn: signedIn === 'yes' ? true : signedIn === 'no' ? false : null,
        });
      });
      return { ok: true, value: await Promise.all(found) };
    },

    async models(machine, name) {
      const tool = tools[name];
      if (!tool) return { ok: true, value: [] };
      const { models, program } = tool;
      if (Array.isArray(models)) return { ok: true, value: models };
      const { args } = models;
      const listed = await run(machine, { program, args, timeoutMs: checkTimeoutMs });
      if (!listed.ok) return machineFailed(listed.problem);
      const { exitCode, output, errors } = listed.value;
      const text = new TextDecoder().decode(output);
      if (exitCode !== 0) {
        const said = errors.trim() || text;
        return { ok: false, problem: explainFailure(tool, machine.device, exitCode, said) };
      }
      try {
        return { ok: true, value: models.read(text) };
      } catch {
        const message = `${reviewToolNames[name]} listed its models in a way that the hub does not understand.`;
        return { ok: false, problem: { kind: 'failed', message } };
      }
    },
  };
}

const signInFileOf = (tool: object) =>
  'signInFile' in tool && typeof tool.signInFile === 'string' ? tool.signInFile : '-';
