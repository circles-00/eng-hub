import { quoteForShell } from './shell';

/** Turns the SSH server on. */
export function sshServerCommand(system: string): string {
  return /^macos$/i.test(system)
    ? 'sudo systemsetup -setremotelogin on'
    : 'sudo systemctl enable --now sshd || sudo systemctl enable --now ssh';
}

/**
 * One word for `sh`, because the user's own shell reads it first, and fish has no here-documents.
 * What `installs` names is only looked for, and never installed.
 */
export function setupScript(publicKey: string, installs: readonly (readonly [string, string])[]) {
  const script = `
# Lets your eng-system hub sign in to this machine over SSH, as you.
# It changes one file: ~/.ssh/authorized_keys. You can run it again at any time.
set -eu
umask 077
key="${publicKey}"
file=$HOME/.ssh/authorized_keys
old_mode=
if [ -f "$file" ]; then
  old_mode=$(ls -ld "$file" | awk '{print $1}')
fi

if [ -n "$old_mode" ] && awk -v k="$key" '
  /^[[:space:]]*#/ { next }
  { s = " " $0 " "; gsub(/[[:space:]]/, " ", s); if (index(s, " " k " ") > 0) { found = 1; exit } }
  END { exit !found }
' "$file"; then
  echo "Unchanged: the key of the hub is already in $file"
else
  [ -d "$HOME/.ssh" ] || { mkdir "$HOME/.ssh"; echo "Made: $HOME/.ssh"; }
  # A last line without an end would swallow the new one.
  if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then echo >> "$file"; fi
  echo "restrict,pty,port-forwarding $key eng-system-hub" >> "$file"
  echo "Added: the key of the hub, as the last line of $file"
  chmod 600 "$file"
  case "$old_mode" in
    ""|-rw-------*) ;;
    *) echo "Changed: permissions of $file to 600" ;;
  esac
fi

echo
echo "Nothing else was changed. Looking at what the hub needs:"
if ssh-keyscan -T 3 localhost 2>/dev/null | grep -q .; then
  echo "  Ready: SSH"
elif [ "$(uname)" = Darwin ]; then
  echo "  Missing: SSH. Turn it on with: ${sshServerCommand('macOS')}"
else
  echo "  Missing: SSH. Turn it on with: ${sshServerCommand('linux')}"
fi
look() {
  if PATH=$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin command -v "$1" >/dev/null 2>&1
  then echo "  Ready: $1"
  else echo "  Missing: $1. $2"
  fi
}
look git "Install it with your package manager."
${installs.map(([program, command]) => `look ${program} "Install it with: ${command}"`).join('\n')}

echo
echo "Now add this machine in the hub."
echo "  User name: $(id -un)"
host_key=/etc/ssh/ssh_host_ed25519_key.pub
if [ -r "$host_key" ]; then
  echo "  Fingerprint: $(ssh-keygen -lf "$host_key" | cut -d ' ' -f 2)"
fi
`;
  return `sh -c ${quoteForShell(script)}\n`;
}
