import { type FoundTool, type ReviewTool, reviewToolNames, reviewToolSchema } from '@eng/contracts';
import type { MachineAccess, MachineExecutor, ReviewTools } from '@eng/core';
import { boxExits, tryBox } from './box';
import { explainFailure, keyringSignInOnly, needsBox, needsSignIn } from './failure';
import type { BoxedTool } from './tool';
import { tools, unproven, whyUnproven } from './tools';
import { machineFailed } from './worktree';

const checkTimeoutMs = 30_000;

/**
 * Merge the user's login/interactive shell PATH when running against a real user home so tools
 * installed via fish_user_paths, mise, fnm, nvm, cargo or pnpm are always discovered over SSH.
 */
const loadUserShellPath = `
real_home=$(eval printf '%s' ~ 2>/dev/null)
if [ "$HOME" = "$real_home" ]; then
  list=$(mktemp) && {
    "\${SHELL:-/bin/sh}" -lic env </dev/null >"$list" 2>/dev/null &
    shell=$! waited=0
    while kill -0 "$shell" 2>/dev/null && [ "$waited" -lt 30 ]; do sleep 0.1; waited=$((waited + 1)); done
    kill -9 "$shell" 2>/dev/null
    own_path=$(sed -n 's/^PATH=//p' "$list" | tail -n 1)
    rm -f "$list"
    PATH=\${own_path:+$own_path:}$PATH
    export PATH
  }
fi
`;

/**
 * Of a sign-in it looks whether the file is there first, and for keyring-backed tools asks their
 * read-only status flag. The tools get another home folder for `--version`, so that they change
 * nothing in the user's. `$1` is Claude's own folder, and the rest are a program and its file in turns.
 */
const lookForTools = `
claude=$1
shift
${loadUserShellPath}
probe=$(umask 077; mktemp -d)
trap 'rm -rf "$probe"' EXIT
while [ $# -gt 0 ]; do
  path=$(command -v "$1" 2>/dev/null) version= signed_in=no
  [ -n "$path" ] && [ ! -x "$path" ] && path=
  if [ -n "$path" ]; then
    version=$(HOME=$probe CLAUDE_CONFIG_DIR=$probe "$path" --version 2>/dev/null </dev/null | head -n 1)
    if [ -z "$version" ] && [ "$1" != claude ]; then
      version=$("$path" --version 2>/dev/null </dev/null | head -n 1)
    fi
    file=$HOME/$2
    [ "$1" = claude ] && file=$HOME/\${claude:-.claude}/.credentials.json
    if [ -s "$file" ]; then
      signed_in=yes
    elif [ "$1" = gemini ] && [ -s "$HOME/.gemini/google_accounts.json" ]; then
      signed_in=yes
    elif [ "$1" = cursor-agent ] && [ -s "$HOME/.cursor/auth.json" ]; then
      signed_in=yes
    elif [ "$1" = opencode ] && [ -n "$XDG_DATA_HOME" ] && [ -s "$XDG_DATA_HOME/opencode/auth.json" ]; then
      signed_in=yes
    elif [ "$1" = agy ]; then
      status_out=$("$path" login --status 2>&1 </dev/null) && status_rc=0 || status_rc=$?
      if [ "$status_rc" -eq 0 ] && [ "$status_out" != "$version" ]; then
        signed_in=keyring
      elif [ "$(uname)" = Darwin ]; then
        signed_in=unknown
      fi
    elif [ "$1" = codex ]; then
      status_out=$("$path" login status 2>&1 </dev/null) && status_rc=0 || status_rc=$?
      if [ "$status_rc" -eq 0 ] && [ "$status_out" != "$version" ]; then
        signed_in=keyring
      elif [ "$(uname)" = Darwin ]; then
        signed_in=unknown
      fi
    elif [ "$(uname)" = Darwin ]; then
      signed_in=unknown
    fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\n' "$1" "$path" "$version" "$signed_in"
  shift 2
done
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
  agy usage --json 2>&1 </dev/null | head -c 40000
  printf '\\n===AGY_EXIT:%s===\\n' "$?"
fi

printf '===CODEX===\\n'
if [ -d "$HOME/.codex/sessions" ]; then
  sessions_count=$(find "$HOME/.codex/sessions" -type f -name '*.jsonl' 2>/dev/null | wc -l | tr -d ' ')
  latest_file=$(find "$HOME/.codex/sessions" -type f -name '*.jsonl' -printf '%T@\\t%p\\n' 2>/dev/null | sort -nr | head -n 1 | cut -f2-)
  if [ -z "$latest_file" ]; then
    latest_file=$(ls -t "$HOME/.codex/sessions"/*/*/*/*.jsonl "$HOME/.codex/sessions"/*.jsonl 2>/dev/null | head -n 1)
  fi
  printf 'SESSIONS:%s\\n' "$sessions_count"
  if [ -n "$latest_file" ] && [ -f "$latest_file" ]; then
    grep -o '"rate_limits":{[^}]*\\({[^}]*}[^}]*\\)*}' "$latest_file" 2>/dev/null | tail -n 1
    printf '\\n'
    grep -o '"total_token_usage":{[^}]*}' "$latest_file" 2>/dev/null | tail -n 1
    printf '\\n'
    date -u -r "$latest_file" '+LAST_AT:%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || true
  fi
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
