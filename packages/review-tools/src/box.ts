/// <reference path="./text-files.d.ts" />
import type { Command, FolderFile } from '@eng/core';
import reader from './reader.pl' with { type: 'text' };
import { type BoxedTool, textFile } from './tool';

/**
 * Bubblewrap around a tool that does not keep to a review's limits by itself. The tool sees the
 * system's programs, the checkout and the library, and can change none of them. Its home folder is
 * one of its own, so that no settings, rules, skills, hooks or conversations of the user get in. It
 * starts in an empty folder, so that none of the change do. It has the network, which it needs for
 * its own service. That it can't use this for more is because it has no tools but our reader.
 */

export const boxHome = '/home/review';

/** Exit codes of our own, away from those of the tools. */
export const boxExits = { noConversation: 92, signedOut: 93, noBox: 94 } as const;

const readerFile = 'reader.pl';
const keptDays = 30;

/**
 * `sign_in` is a link in the tool's own home to the user's file, whose folder it can write to. The
 * tool replaces that file when it renews a sign-in. A copy, or the file alone, would lose the new
 * one and sign the user out.
 */
const enter = `
umask 077
program=$1 package=$2 sign_in=$3 state=$4 from=$5 files=$6 checkout=$7 library=$8
shift 8
command -v bwrap >/dev/null && [ -x /usr/bin/perl ] || exit ${boxExits.noBox}
real_home=$(eval printf '%s' ~ 2>/dev/null)
if [ "$HOME" = "$real_home" ] && ! command -v "$program" >/dev/null 2>&1; then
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
case "$program" in
  /*) [ -x "$program" ] && found=$program || exit 127 ;;
  *) found=$(command -v "$program") || exit 127 ;;
esac
found=$(readlink -f "$found")
owned=$found
[ -z "$package" ] || [ ! -f "\${found%/*/*}/$package" ] || owned=\${found%/*/*}
if [ -n "$sign_in" ]; then
  login=$(readlink -f "$HOME/$sign_in") && [ -s "$login" ] || exit ${boxExits.signedOut}
fi
if [ -n "$from" ]; then
  [ -d "$from" ] || exit ${boxExits.noConversation}
  touch "$from"
  cp -a "$from" "$state" || exit 1
fi

# Each step puts its options before those that are there. Bubblewrap follows them in order, so the
# last step comes first, and what later steps make can be covered by earlier ones.
set -- -- "$found" "$@"
for folder in "$files" "$checkout" "$library"; do
  [ -z "$folder" ] || set -- --ro-bind "$folder" "$folder" "$@"
done
if [ -n "$files" ]; then
  while IFS= read -r file; do
    [ -z "$file" ] || set -- --ro-bind "$files/settings/$file" "${boxHome}/$file" "$@"
  done <<END
$(cd "$files/settings" && find . -type f | sed 's|^\\./||')
END
fi
set -- --ro-bind "$owned" "$owned" "$@"
if [ -n "$sign_in" ]; then
  mkdir -p "$state/\${sign_in%/*}"
  ln -sfn "$login" "$state/$sign_in"
  set -- --bind "\${login%/*}" "\${login%/*}" "$@"
fi
if [ -n "$state" ]; then
  mkdir -p "$state"
  set -- --bind "$state" ${boxHome} "$@"
else
  set -- --tmpfs ${boxHome} "$@"
fi
for folder in bin sbin lib lib64; do
  if [ -L "/$folder" ]; then set -- --symlink "$(readlink "/$folder")" "/$folder" "$@"
  elif [ -d "/$folder" ]; then set -- --ro-bind "/$folder" "/$folder" "$@"; fi
done
for file in ssl ca-certificates pki resolv.conf hosts nsswitch.conf; do
  set -- --ro-bind-try "/etc/$file" "/etc/$file" "$@"
done
exec bwrap --unshare-all --share-net --die-with-parent --new-session --clearenv \\
  --setenv HOME ${boxHome} --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \\
  --proc /proc --dev /dev --tmpfs /tmp --dir /work --chdir /work --ro-bind /usr /usr "$@"
`;

export interface Box {
  tool: Pick<BoxedTool, 'program' | 'packageFile' | 'signInFile'>;
  /** Becomes its home folder. */
  state: string;
  /** Null to start with an empty one. */
  copyOf: string | null;
  /** The folder of `boxFiles`. */
  files: string;
  checkout: string;
  library: string;
  args: readonly string[];
}

export function boxCommand({ tool, state, copyOf, files, checkout, library, args }: Box): Command {
  const { program, packageFile, signInFile } = tool;
  const places = [state, copyOf ?? '', files, checkout, library];
  return {
    program: '/bin/sh',
    args: ['-c', enter, 'sh', program, packageFile ?? '', signInFile, ...places, ...args],
  };
}

/** Whether a tool starts in a box, without its sign-in or any code. It should tell its version. */
export function tryBox({ program, packageFile }: Box['tool']): Command {
  const nothing = ['', '', '', '', '', ''];
  return {
    program: '/bin/sh',
    args: ['-c', enter, 'sh', program, packageFile ?? '', ...nothing, '--version'],
  };
}

export const readerCommand = (files: string, ...readable: string[]) => [
  '/usr/bin/perl',
  `${files}/${readerFile}`,
  ...readable,
];

export function boxFiles(settings: Record<string, string>): FolderFile[] {
  return [
    textFile(readerFile, reader),
    ...Object.entries(settings).map(([path, text]) => textFile(`settings/${path}`, text)),
  ];
}

/** Conversations are kept as long as a user is likely to ask about a review. */
export const forgetOldConversations = (folder: string): Command => ({
  program: '/bin/sh',
  args: [
    '-c',
    `[ ! -d "$1" ] || find "$1" -mindepth 1 -maxdepth 1 -mtime +${keptDays} -exec rm -rf -- {} +`,
    'sh',
    folder,
  ],
});
