import type { Command } from '@eng/core';

/**
 * Runs a tool for as long as our end of its input stays open, so that it also ends when the
 * connection or the hub does. `$1` is the size of its input in bytes and `$2` where to keep that
 * until the tool has it open. Tools ask git about the folder they are in, and that git gets no
 * settings that could name a program of the change.
 */
const keepWhileConnected = `
umask 077
exec 3<&0
head -c "$1" <&3 >"$2" || exit 1
exec 4<"$2"
rm -f "$2"
shift 2
unset $(env | sed -n 's/^\\(GIT_[A-Z_]*\\)=.*/\\1/p')
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
"$@" <&4 3<&- 4<&- &
tool=$!
{
  read -r _
  kill "$tool"
  sleep 5
  kill -9 "$tool"
} <&3 >/dev/null 2>&1 4<&- &
watcher=$!
exec 3<&- 4<&-
wait "$tool"
code=$?
kill "$watcher" 2>/dev/null
exit "$code"
`;

export function whileConnected(
  { program, args = [], ...rest }: Command,
  { input, inputFile }: { input: string; inputFile: string },
): Command {
  const size = String(Buffer.byteLength(input));
  return {
    ...rest,
    program: '/bin/sh',
    args: ['-c', keepWhileConnected, 'sh', size, inputFile, program, ...args],
  };
}
