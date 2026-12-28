import type { MachinePart } from '@eng/contracts';
import {
  type FoundRepository,
  type MachineAccess,
  type MachineExecutor,
  type MachineResult,
  type MachineSurvey,
  machineProblemText,
} from '@eng/core';
import { sshServerCommand } from './setup-script';
import { findFolder, noFolderExit, script } from './shell';

const checkTimeoutMs = 25_000;
const mostFound = 200;

/** The program that keeps agents running. Only `agent-runtime` knows which one that is. */
export interface AgentProgram {
  program: string;
  oldestVersion: string;
  install: string;
  update: string;
}

/** SSH starts no login shell, so programs in the user's own folders are not in its path. */
const checkTools = `
runner=$1
claude_folder=$2
look() {
  found=$(command -v "$1" 2>/dev/null) && [ -x "$found" ] && return
  for folder in "$HOME/.local/bin" "$HOME/bin" "$HOME/.claude/local" "$HOME/.bun/bin" \\
    "$HOME/.volta/bin" "$HOME/.npm-global/bin" "$HOME/.local/share/mise/shims" "$HOME/.asdf/shims" \\
    "$HOME/.nix-profile/bin" /opt/homebrew/bin /usr/local/bin /home/linuxbrew/.linuxbrew/bin \\
    "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/share/fnm/node-versions/*/installation/bin
  do
    found=$folder/$1
    [ -x "$found" ] && return
  done
  found=
}
tell() { printf '%s\\t%s\\t%s\\n' "$1" "$2" "$3"; }
version() {
  look "$1"
  [ -n "$found" ] || { tell "$2" '' ''; return; }
  PATH=\${found%/*}:$PATH
  tell "$2" "$found" "$("$found" --version 2>/dev/null </dev/null | head -n 1)"
}
tell ssh '' "$(ssh -V 2>&1 | head -n 1)"
version git git
version "$runner" runner
probe=$(umask 077; mktemp -d)
trap 'rm -rf "$probe"' EXIT
look claude
if [ -n "$found" ]; then
  PATH=\${found%/*}:$PATH
  tell claude "$found" "$(CLAUDE_CONFIG_DIR="$probe" "$found" --version 2>/dev/null </dev/null | head -n 1)"
else
  tell claude '' ''
fi
for manager in apt-get dnf pacman zypper apk brew; do
  command -v "$manager" >/dev/null 2>&1 && { tell manager '' "$manager"; break; }
done
if [ -n "$found" ]; then
  # Copy only what Claude reads into a private CLAUDE_CONFIG_DIR so checking sign-in can never
  # migrate or rewrite the user's ~/.claude files or create backups there.
  copy_if() { [ -f "$1" ] && [ -r "$1" ] && (umask 077; cat "$1" > "$2") 2>/dev/null || true; }
  if [ -n "$claude_folder" ]; then
    src_dir=$HOME/$claude_folder
    src_json=$src_dir/.claude.json
  else
    src_dir=$HOME/.claude
    src_json=$HOME/.claude.json
  fi
  if [ -e "$src_json" ] || [ -e "$src_dir/.credentials.json" ]; then
    copy_if "$src_json" "$probe/.claude.json"
    copy_if "$src_dir/.credentials.json" "$probe/.credentials.json"
    copy_if "$src_dir/settings.json" "$probe/settings.json"
    copy_if "$src_dir/settings.local.json" "$probe/settings.local.json"
    answer=$(CLAUDE_CONFIG_DIR="$probe" "$found" auth status --json 2>/dev/null </dev/null | tr -d ' \\n' | grep -o '"loggedIn":[a-z]*')
  else
    answer='"loggedIn":false'
  fi
  tell signed_in '' "$answer"
fi
tell ok '' 1
`;

const installGit: Record<string, string> = {
  'apt-get': 'sudo apt-get install git',
  dnf: 'sudo dnf install git',
  pacman: 'sudo pacman -S git',
  zypper: 'sudo zypper install git',
  apk: 'sudo apk add git',
  brew: 'brew install git',
};

const listSkills = `${findFolder}
for file in SKILL.md */SKILL.md; do
  if [ -f "$file" ]; then printf '%s\\n' "$folder/\${file%SKILL.md}"; fi
done | head -n ${mostFound}
`;

// Folders with many files and no projects are skipped. Worktrees have a file called .git.
const listRepositories = `${findFolder}
command -v git >/dev/null 2>&1 || PATH=$PATH:/opt/homebrew/bin:/usr/local/bin
find "$folder/" -maxdepth 5 \\( -name node_modules -o -name .cache -o -name .local -o -name Library \\) -prune \\
  -o -type d -name .git -print -prune 2>/dev/null | head -n ${mostFound} | while IFS= read -r found; do
  path=\${found%/.git}
  path=\${path%/}
  remote=$(git -C "$path" config --get remote.origin.url 2>/dev/null)
  branch=$(git -C "$path" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)
  printf '%s\\t%s\\t%s\\n' "$path" "$remote" "\${branch#origin/}"
done
`;

export function createSurvey({ run }: Pick<MachineExecutor, 'run'>, agents: AgentProgram) {
  async function lines(
    machine: MachineAccess,
    text: string,
    folder: string,
  ): Promise<MachineResult<string[]>> {
    const result = await run(machine, { ...script(text, folder), timeoutMs: checkTimeoutMs });
    if (!result.ok) return result;
    if (result.value.exitCode === noFolderExit) return { ok: false, problem: 'no_such_folder' };
    if (result.value.exitCode !== 0) return { ok: false, problem: 'failed' };
    return { ok: true, value: textOf(result.value.output) };
  }

  const survey: MachineSurvey = {
    async check(machine, { system, claudeFolder }) {
      const result = await run(machine, {
        ...script(checkTools, agents.program, claudeFolder ?? ''),
        timeoutMs: checkTimeoutMs,
      });
      if (!result.ok) {
        const ssh = part('ssh', 'failed', {
          problem: machineProblemText(result.problem, machine),
          command: result.problem === 'ssh_off' ? sshServerCommand(system) : null,
        });
        return [
          ssh,
          ...(['git', 'runner', 'claude'] as const).map((name) => part(name, 'not_checked')),
        ];
      }
      const found = new Map<string, { path: string; text: string }>();
      for (const line of textOf(result.value.output)) {
        const [name = '', path = '', text = ''] = line.split('\t');
        found.set(name, { path, text });
      }
      if (result.value.exitCode !== 0 || found.get('ok')?.text !== '1' || !found.has('ssh')) {
        const user = machine.login ? ` as ${machine.login.user}` : '';
        const ssh = part('ssh', 'failed', {
          problem: `${machine.device} let the hub sign in over SSH, but refused to run commands${user}. Check that this account has a shell and no forced command blocking it.`,
        });
        return [
          ssh,
          ...(['git', 'runner', 'claude'] as const).map((name) => part(name, 'not_checked')),
        ];
      }
      const versionOf = (name: string) => /\d+(\.\d+)+\w*/.exec(found.get(name)?.text ?? '')?.[0];
      const isMac = /^macos$/i.test(system);

      const git = tool('git', 'Git is not installed.', {
        command: isMac
          ? 'xcode-select --install'
          : (installGit[found.get('manager')?.text ?? ''] ?? null),
      });
      const runner = tool('runner', 'The program that keeps agents running is not installed.', {
        command: agents.install,
      });
      const claude = tool('claude', 'Claude Code is not installed.', {
        command: 'curl -fsSL https://claude.ai/install.sh | bash',
      });
      return [
        part('ssh', 'ready', { version: versionOf('ssh') ?? null }),
        git,
        runner.version && isOlder(runner.version, agents.oldestVersion)
          ? {
              ...runner,
              state: 'outdated',
              problem: `The hub needs version ${agents.oldestVersion} or newer.`,
              command: agents.update,
            }
          : runner,
        claude.state === 'ready' ? signedIn(claude) : claude,
      ];

      function tool(
        name: MachinePart['part'],
        problem: string,
        fix: { command: string | null },
      ): MachinePart {
        const path = found.get(name)?.path;
        if (!path) return part(name, 'missing', { problem, ...fix });
        const version = versionOf(name);
        if (version) return part(name, 'ready', { path, version });
        // On a new Mac, git exists and only offers to install itself.
        return part(name, 'failed', { path, problem: `${path} did not tell its version.`, ...fix });
      }

      function signedIn(ready: MachinePart): MachinePart {
        const answer = found.get('signed_in')?.text;
        if (answer === '"loggedIn":true') return ready;
        const folder = claudeFolder && `CLAUDE_CONFIG_DIR="$HOME/${claudeFolder}" `;
        const command = `${folder ?? ''}claude`;
        return answer === '"loggedIn":false'
          ? {
              ...ready,
              state: 'signed_out',
              problem: claudeFolder
                ? 'Claude is not signed in for this workspace. Start it once with this command, answer its questions and sign in.'
                : 'Claude is not signed in. Start it once, answer its questions and sign in.',
              command,
            }
          : {
              ...ready,
              state: 'failed',
              problem: 'Claude did not tell whether it is signed in. Update it, then check again.',
              command: 'claude update',
            };
      }
    },

    async skills(machine, folder) {
      const found = await lines(machine, listSkills, folder);
      return found.ok
        ? { ok: true, value: found.value.map((path) => path.replace(/\/+$/, '')) }
        : found;
    },

    async repositories(machine, folder) {
      const found = await lines(machine, listRepositories, folder);
      if (!found.ok) return found;
      const value = found.value.map((line): FoundRepository => {
        const [path = '', remote = '', branch = ''] = line.split('\t');
        return { path, remote: remote || null, branch: branch || null };
      });
      return { ok: true, value };
    },
  };
  return survey;
}

function part(
  name: MachinePart['part'],
  state: MachinePart['state'],
  more: Partial<MachinePart> = {},
): MachinePart {
  return { part: name, state, version: null, path: null, problem: null, command: null, ...more };
}

function textOf(output: Uint8Array): string[] {
  return new TextDecoder().decode(output).split('\n').filter(Boolean);
}

function isOlder(version: string, oldest: string): boolean {
  return Bun.semver.order(version, oldest) < 0;
}
