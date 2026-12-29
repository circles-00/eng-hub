import { type FoundTool, type ReviewTool, reviewToolNames, reviewToolSchema } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, ReviewTools } from '@eng/core';
import { boxExits, tryBox } from './box';
import { explainFailure, keyringSignInOnly, needsBox, needsSignIn } from './failure';
import { loadUserShellPath } from './limited';
import type { BoxedTool } from './tool';
import { tools, unproven, whyUnproven } from './tools';
import { machineFailed } from './worktree';

const checkTimeoutMs = 30_000;

/**
 * Of a sign-in it looks whether the file is there first, and for keyring-backed tools asks their
 * read-only status flag. The tools get another home folder for `--version`, so that they change
 * nothing in the user's. `$1` is Claude's own folder, and the rest are a program and its file in
 * turns. Each is looked at on its own with a limit, so that one that hangs holds up nobody.
 */
const lookForTools = `
claude=$1
shift
${loadUserShellPath}
probe=$(umask 077; mktemp -d)
trap 'rm -rf "$probe"' EXIT
look_for() {
  path=$(command -v "$1" 2>/dev/null) version= signed_in=no
  out=$probe/$1.out own_home=$probe/$1
  [ -n "$path" ] && [ ! -x "$path" ] && path=
  if [ -n "$path" ]; then
    mkdir -p "$own_home"
    limited "$out" 5 env HOME="$own_home" CLAUDE_CONFIG_DIR="$own_home" "$path" --version
    version_exit=$?
    version=$(head -n 1 "$out")
    if [ -z "$version" ] && [ "$1" != claude ] && [ "$version_exit" -ne 124 ]; then
      limited "$out" 5 "$path" --version
      version=$(head -n 1 "$out")
    fi
    file=$HOME/$2
    [ "$1" = claude ] && file=$HOME/\${claude:-.claude}/.credentials.json
    status=
    [ "$1" = agy ] && status='login --status'
    [ "$1" = codex ] && status='login status'
    if [ -s "$file" ]; then
      signed_in=yes
    elif [ "$1" = gemini ] && [ -s "$HOME/.gemini/google_accounts.json" ]; then
      signed_in=yes
    elif [ "$1" = cursor-agent ] && [ -s "$HOME/.cursor/auth.json" ]; then
      signed_in=yes
    elif [ "$1" = opencode ] && [ -n "$XDG_DATA_HOME" ] && [ -s "$XDG_DATA_HOME/opencode/auth.json" ]; then
      signed_in=yes
    elif [ -n "$status" ]; then
      limited "$out" 5 "$path" $status
      status_exit=$?
      # An older one that knows no such question answers with its version.
      if [ "$status_exit" -eq 0 ] && [ "$(cat "$out" "$out.err")" != "$version" ]; then
        signed_in=keyring
      elif [ "$status_exit" -eq 124 ] || [ "$(uname)" = Darwin ]; then
        signed_in=unknown
      fi
    elif [ "$(uname)" = Darwin ]; then
      signed_in=unknown
    fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\n' "$1" "$path" "$version" "$signed_in"
}
looks=
while [ $# -gt 0 ]; do
  look_for "$1" "$2" >"$probe/$1.found" &
  looks="$looks $!"
  shift 2
done
wait $looks
cat "$probe"/*.found
`;

interface Seen {
  path: string | null;
  version: string | null;
  signedIn: boolean | null;
  keyringOnly?: boolean;
}

const versionIn = (text = '') => /\d+(\.\d+)+/.exec(text)?.[0] ?? null;

export function createReviewTools({ run }: Pick<MachineExecutor, 'run'>): ReviewTools {
  /** Tells why not, or null. */
  async function tryInBox(
    tool: BoxedTool,
    machine: MachineAccess,
    programPath: string | null,
  ): Promise<Pick<FoundTool, 'version' | 'problem'>> {
    const name = reviewToolNames[tool.tool];
    const { device } = machine;
    const tried = await run(machine, {
      ...tryBox({ ...tool, program: programPath ?? tool.program }),
      timeoutMs: checkTimeoutMs,
    });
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
    { path, version, signedIn, keyringOnly }: Seen,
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
    const boxed = await tryInBox(tool, machine, path);
    const signInProblem = keyringOnly
      ? keyringSignInOnly(tool, machine.device)
      : signedIn === false
        ? signIn
        : null;
    return {
      ...found,
      version: boxed.version ?? version,
      canReview: boxed.problem === null && !keyringOnly,
      problem: boxed.problem ?? signInProblem,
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
        const isKeyring = signedIn === 'keyring';
        return describeTool(machine, name, {
          path: path || null,
          version: versionIn(version),
          signedIn: signedIn === 'yes' || isKeyring ? true : signedIn === 'no' ? false : null,
          keyringOnly: isKeyring,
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
      const listed = await run(machine, {
        program: '/bin/sh',
        args: ['-c', `${loadUserShellPath}exec "$@"`, 'sh', program, ...args],
        timeoutMs: checkTimeoutMs,
      });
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

    async probeUsage(machine, { claudeFolder }) {
      const probed = await run(machine, {
        program: '/bin/sh',
        args: ['-c', probeUsageScript, 'sh', claudeFolder ?? '.claude'],
        timeoutMs: checkTimeoutMs,
      });
      if (!probed.ok) return probed;
      return {
        ok: true,
        value: probed.value.exitCode === 0 ? new TextDecoder().decode(probed.value.output) : '',
      };
    },
  };
}

/**
 * Collects non-secret usage, quota and session activity telemetry for `agy`, `codex` and `claude`
 * on a machine in a single shell invocation. Credential files are never read.
 */
const probeUsageScript = `
claude_folder=\${1:-.claude}
${loadUserShellPath}
printf '===AGY===\\n'
if command -v agy >/dev/null 2>&1; then
  usage=$(umask 077; mktemp) && {
    limited "$usage" 10 agy usage --json
    usage_exit=$?
    head -c 40000 "$usage"
    [ "$usage_exit" -eq 0 ] || head -c 1000 "$usage.err"
    rm -f "$usage" "$usage.err"
    printf '\\n===AGY_EXIT:%s===\\n' "$usage_exit"
  }
fi

printf '===CODEX===\\n'
if [ -d "$HOME/.codex/sessions" ]; then
  sessions_count=$(find "$HOME/.codex/sessions" -type f -name '*.jsonl' 2>/dev/null | wc -l | tr -d ' ')
  printf 'SESSIONS:%s\\n' "$sessions_count"
  find "$HOME/.codex/sessions" -type f -name '*.jsonl' -exec ls -t {} + 2>/dev/null | head -n 5 | {
    newest=
    while IFS= read -r file; do
      [ -n "$newest" ] || { newest=$file; date -u -r "$file" '+LAST_AT:%Y-%m-%dT%H:%M:%SZ' 2>/dev/null; }
      line=$(grep '"rate_limits":{' "$file" 2>/dev/null | tail -n 1)
      [ -n "$line" ] || continue
      printf '%s\\n' "$line" | sed -n 's/.*"timestamp":"\\([^"]*\\)".*/LIMITS_AT:\\1/p'
      printf '%s\\n' "$line" | grep -o '"rate_limits":{[^}]*\\({[^}]*}[^}]*\\)*}'
      printf '\\n'
      grep -o '"total_token_usage":{[^}]*}' "$file" 2>/dev/null | tail -n 1
      break
    done
  }
fi

printf '===CLAUDE===\\n'
cdir="$HOME/$claude_folder"
if [ -d "$cdir/projects" ]; then
  csessions=$(find "$cdir/projects" -maxdepth 2 -type f -name '*.jsonl' 2>/dev/null | wc -l | tr -d ' ')
  clatest=$(find "$cdir/projects" -maxdepth 2 -type f -name '*.jsonl' -printf '%T@\\t%p\\n' 2>/dev/null | sort -nr | head -n 1 | cut -f2-)
  if [ -z "$clatest" ]; then
    clatest=$(ls -t "$cdir/projects"/*/*.jsonl 2>/dev/null | head -n 1)
  fi
  printf 'SESSIONS:%s\\n' "$csessions"
  if [ -n "$clatest" ] && [ -f "$clatest" ]; then
    date -u -r "$clatest" '+LAST_AT:%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || true
  fi
fi
if [ -f "$cdir/stats-cache.json" ]; then
  head -c 25000 "$cdir/stats-cache.json" 2>/dev/null
  printf '\\n'
fi
printf '===END===\\n'
`;

const signInFileOf = (tool: object) =>
  'signInFile' in tool && typeof tool.signInFile === 'string' ? tool.signInFile : '-';
